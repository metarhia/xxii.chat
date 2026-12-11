import { decodeQr, MIN_VERSION, MAX_VERSION } from './qr.js';

const grayscale = ({ data, width, height }) => {
  const pixels = new Uint8Array(width * height);
  let low = 255;
  let high = 0;
  for (let i = 0, at = 0; i < pixels.length; i++, at += 4) {
    const value = (data[at] * 77 + data[at + 1] * 150 + data[at + 2] * 29) >> 8;
    const alpha = data[at + 3] / 255;
    const gray = Math.round(value * alpha + 255 * (1 - alpha));
    pixels[i] = gray;
    low = Math.min(low, gray);
    high = Math.max(high, gray);
  }
  if (high - low < 32) return null;
  const threshold = (high + low) / 2;
  return pixels.map((value) => Number(value < threshold));
};

const moduleOf = (runs) => {
  const sum = runs.reduce((total, count) => total + count, 0);
  const size = sum / 7;
  const near = (count, index) => {
    const expected = size * (index === 2 ? 3 : 1);
    return Math.abs(count - expected) <= expected * 0.55;
  };
  return size >= 1 && runs.every(near) ? size : 0;
};

const cross = (at, middle, span, size) => {
  const runs = [0, 0, 1, 0, 0];
  const limit = Math.ceil(size * 5);
  let from = middle;
  let to = middle + 1;
  for (let run = 2; run >= 0; run--) {
    const color = run % 2 === 0 ? 1 : 0;
    while (from > 0 && at(from - 1) === color) {
      from--;
      if (++runs[run] > limit) return null;
    }
  }
  for (let run = 2; run <= 4; run++) {
    const color = run % 2 === 0 ? 1 : 0;
    while (to < span && at(to) === color) {
      to++;
      if (++runs[run] > limit) return null;
    }
  }
  const module = moduleOf(runs);
  if (!module || module > size * 2 || module < size / 2) return null;
  return { position: to - runs[4] - runs[3] - runs[2] / 2, module };
};

const finders = (pixels, width, height) => {
  const centers = [];
  const at = (x, y) => pixels[y * width + x];
  const add = (x, y, size) => {
    const vertical = cross((j) => at(Math.floor(x), j), y, height, size);
    if (!vertical) return;
    const horizontal = cross(
      (i) => at(i, Math.floor(vertical.position)),
      Math.floor(x),
      width,
      size,
    );
    if (!horizontal) return;
    const { position: cx, module: sx } = horizontal;
    const { position: cy, module: sy } = vertical;
    const match = centers.find(
      ({ x, y, sx }) => Math.hypot(x - cx, y - cy) < Math.max(sx, size) * 2,
    );
    if (!match) {
      centers.push({ x: cx, y: cy, sx, sy, count: 1 });
      return;
    }
    const count = ++match.count;
    match.x += (cx - match.x) / count;
    match.y += (cy - match.y) / count;
    match.sx += (sx - match.sx) / count;
    match.sy += (sy - match.sy) / count;
  };
  for (let y = 0; y < height; y++) {
    const runs = [0, 0, 0, 0, 0];
    let color = 0;
    for (let x = 0; x <= width; x++) {
      const next = x === width ? 0 : at(x, y);
      if (next !== color) {
        if (color === 1) {
          const size = moduleOf(runs);
          if (size) add(x - runs[4] - runs[3] - runs[2] / 2, y, size);
        }
        runs.shift();
        runs.push(0);
        color = next;
      }
      runs[4]++;
    }
  }
  return centers
    .filter(({ count }) => count >= 2)
    .sort((a, b) => b.count - a.count)
    .slice(0, 12);
};

const vector = (from, to) => {
  const x = to.x - from.x;
  const y = to.y - from.y;
  return { x, y, length: Math.hypot(x, y) };
};

const dimension = (origin, end, direction) => {
  const sx = (origin.sx + end.sx) / 2;
  const sy = (origin.sy + end.sy) / 2;
  const x = Math.abs(direction.x);
  const y = Math.abs(direction.y);
  const module = x >= y ? sx : sy;
  const projected = Math.max(x, y) / direction.length;
  return direction.length / (module * projected);
};

const grid = (pixels, width, height, origin, u, v, size) => {
  const rows = [];
  const step = size - 7;
  for (let row = 0; row < size; row++) {
    const values = new Uint8Array(size);
    for (let col = 0; col < size; col++) {
      const a = (col - 3) / step;
      const b = (row - 3) / step;
      const x = Math.floor(origin.x + a * u.x + b * v.x);
      const y = Math.floor(origin.y + a * u.y + b * v.y);
      if (x < 0 || y < 0 || x >= width || y >= height) return null;
      values[col] = pixels[y * width + x];
    }
    rows.push(values);
  }
  return decodeQr(rows);
};

const sample = (pixels, width, height, origin, first, second) => {
  let u = vector(origin, first);
  let v = vector(origin, second);
  const ratio = u.length / v.length;
  if (ratio < 0.65 || ratio > 1.54) return null;
  const dot = u.x * v.x + u.y * v.y;
  if (Math.abs(dot) > u.length * v.length * 0.3) return null;
  const span = (dimension(origin, first, u) + dimension(origin, second, v)) / 2;
  const version = Math.round((span - 10) / 4);
  if (u.x * v.y < u.y * v.x) [u, v] = [v, u];
  for (const offset of [0, -1, 1, -2, 2]) {
    const candidate = version + offset;
    if (candidate < MIN_VERSION || candidate > MAX_VERSION) continue;
    const size = 17 + candidate * 4;
    const text = grid(pixels, width, height, origin, u, v, size);
    if (text !== null) return text;
  }
  return null;
};

const scanQrImage = (image) => {
  const { width, height } = image;
  const pixels = grayscale(image);
  if (!pixels) return null;
  const centers = finders(pixels, width, height);
  for (const origin of centers) {
    const others = centers.filter((center) => center !== origin);
    for (let i = 0; i < others.length - 1; i++) {
      for (let j = i + 1; j < others.length; j++) {
        const text = sample(
          pixels,
          width,
          height,
          origin,
          others[i],
          others[j],
        );
        if (text !== null) return text;
      }
    }
  }
  return null;
};

export { scanQrImage };
