const MIN_VERSION = 1;
const MAX_VERSION = 20;
const MARGIN = 4;
const PAD = [0xec, 0x11];
const FORMAT_MASK = 0x5412;
const FORMAT_POLY = 0x537;
const VERSION_POLY = 0x1f25;
const MASKS = 8;
const PENALTY_RUN = 3;
const PENALTY_BLOCK = 3;
const PENALTY_FINDER = 40;
const PENALTY_BALANCE = 10;

const BLOCKS = [
  null,
  [10, [[1, 16]]],
  [16, [[1, 28]]],
  [26, [[1, 44]]],
  [18, [[2, 32]]],
  [24, [[2, 43]]],
  [16, [[4, 27]]],
  [18, [[4, 31]]],
  [
    22,
    [
      [2, 38],
      [2, 39],
    ],
  ],
  [
    22,
    [
      [3, 36],
      [2, 37],
    ],
  ],
  [
    26,
    [
      [4, 43],
      [1, 44],
    ],
  ],
  [
    30,
    [
      [1, 50],
      [4, 51],
    ],
  ],
  [
    22,
    [
      [6, 36],
      [2, 37],
    ],
  ],
  [
    22,
    [
      [8, 37],
      [1, 38],
    ],
  ],
  [
    24,
    [
      [4, 40],
      [5, 41],
    ],
  ],
  [
    24,
    [
      [5, 41],
      [5, 42],
    ],
  ],
  [
    28,
    [
      [7, 45],
      [3, 46],
    ],
  ],
  [
    28,
    [
      [10, 46],
      [1, 47],
    ],
  ],
  [
    26,
    [
      [9, 43],
      [4, 44],
    ],
  ],
  [
    26,
    [
      [3, 44],
      [11, 45],
    ],
  ],
  [
    26,
    [
      [3, 41],
      [13, 42],
    ],
  ],
];

const fail = (code) => {
  const error = new Error(code);
  error.code = code;
  throw error;
};

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
let value = 1;
for (let i = 0; i < 255; i++) {
  EXP[i] = value;
  LOG[value] = i;
  value <<= 1;
  if (value > 255) value ^= 0x11d;
}
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];

const multiply = (a, b) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

const generator = (degree) => {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= multiply(poly[j], EXP[i]);
    }
    poly = next;
  }
  return poly;
};

const remainder = (data, degree) => {
  const poly = generator(degree);
  const work = Array.from(data).concat(new Array(degree).fill(0));
  for (let i = 0; i < data.length; i++) {
    const factor = work[i];
    if (factor === 0) continue;
    for (let j = 0; j < poly.length; j++) {
      work[i + j] ^= multiply(poly[j], factor);
    }
  }
  return Uint8Array.from(work.slice(data.length));
};

const layoutOf = (version) => {
  const [ecc, groups] = BLOCKS[version];
  const sizes = groups.flatMap(([count, size]) => Array(count).fill(size));
  const data = sizes.reduce((sum, size) => sum + size, 0);
  return { ecc, sizes, data };
};

const capacityOf = (version) => {
  const bits = layoutOf(version).data * 8;
  const countBits = version < 10 ? 8 : 16;
  return Math.floor((bits - 4 - countBits) / 8);
};

const versionFor = (length) => {
  for (let v = MIN_VERSION; v <= MAX_VERSION; v++) {
    if (length <= capacityOf(v)) return v;
  }
  return fail('qr/too-long');
};

const dataBits = (bytes, version) => {
  const bits = [];
  const push = (number, count) => {
    for (let i = count - 1; i >= 0; i--) bits.push((number >>> i) & 1);
  };
  push(0b0100, 4);
  push(bytes.length, version < 10 ? 8 : 16);
  for (const byte of bytes) push(byte, 8);
  const total = layoutOf(version).data * 8;
  push(0, Math.min(4, total - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);
  const words = [];
  for (let i = 0; i < bits.length; i += 8) {
    let word = 0;
    for (let j = 0; j < 8; j++) word = (word << 1) | bits[i + j];
    words.push(word);
  }
  for (let i = 0; words.length < total / 8; i++) words.push(PAD[i % 2]);
  return words;
};

const interleave = (words, version) => {
  const { ecc, sizes } = layoutOf(version);
  const blocks = [];
  let at = 0;
  for (const size of sizes) {
    const data = words.slice(at, at + size);
    at += size;
    blocks.push({ data, ecc: remainder(data, ecc) });
  }
  const out = [];
  const longest = Math.max(...sizes);
  for (let i = 0; i < longest; i++) {
    for (const block of blocks) {
      if (i < block.data.length) out.push(block.data[i]);
    }
  }
  for (let i = 0; i < ecc; i++) {
    for (const block of blocks) out.push(block.ecc[i]);
  }
  return out;
};

const bitOf = (number, index) => (number >>> index) & 1;

const alignmentOf = (version) => {
  if (version === 1) return [];
  const size = 17 + 4 * version;
  const count = Math.floor(version / 7) + 2;
  const gaps = count - 1;
  const step = Math.ceil(Math.ceil((size - 13) / gaps) / 2) * 2;
  const list = [6];
  for (let at = size - 7; list.length < count; at -= step) {
    list.splice(1, 0, at);
  }
  return list;
};

const createGrid = (size) => ({
  size,
  dark: Array.from({ length: size }, () => new Uint8Array(size)),
  lock: Array.from({ length: size }, () => new Uint8Array(size)),
});

const setFunction = (grid, x, y, isDark) => {
  grid.dark[y][x] = isDark ? 1 : 0;
  grid.lock[y][x] = 1;
};

const finder = (grid, cx, cy) => {
  for (let dy = -4; dy <= 4; dy++) {
    for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx;
      const y = cy + dy;
      const isInside = x >= 0 && x < grid.size && y >= 0 && y < grid.size;
      if (!isInside) continue;
      const distance = Math.max(Math.abs(dx), Math.abs(dy));
      setFunction(grid, x, y, distance !== 2 && distance !== 4);
    }
  }
};

const alignment = (grid, cx, cy) => {
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const distance = Math.max(Math.abs(dx), Math.abs(dy));
      setFunction(grid, cx + dx, cy + dy, distance !== 1);
    }
  }
};

const formatBits = (mask) => {
  const data = mask;
  let rest = data;
  for (let i = 0; i < 10; i++) {
    rest = (rest << 1) ^ ((rest >>> 9) * FORMAT_POLY);
  }
  return ((data << 10) | rest) ^ FORMAT_MASK;
};

const drawFormat = (grid, mask) => {
  const { size } = grid;
  const bits = formatBits(mask);
  const put = (x, y, index) =>
    setFunction(grid, x, y, bitOf(bits, index) === 1);
  for (let i = 0; i <= 5; i++) put(8, i, i);
  put(8, 7, 6);
  put(8, 8, 7);
  put(7, 8, 8);
  for (let i = 9; i < 15; i++) put(14 - i, 8, i);
  for (let i = 0; i < 8; i++) put(size - 1 - i, 8, i);
  for (let i = 8; i < 15; i++) put(8, size - 15 + i, i);
  setFunction(grid, 8, size - 8, true);
};

const drawVersion = (grid, version) => {
  if (version < 7) return;
  let rest = version;
  for (let i = 0; i < 12; i++) {
    rest = (rest << 1) ^ ((rest >>> 11) * VERSION_POLY);
  }
  const bits = (version << 12) | rest;
  for (let i = 0; i < 18; i++) {
    const isDark = bitOf(bits, i) === 1;
    const a = grid.size - 11 + (i % 3);
    const b = Math.floor(i / 3);
    setFunction(grid, a, b, isDark);
    setFunction(grid, b, a, isDark);
  }
};

const drawFunctions = (grid, version) => {
  const { size } = grid;
  for (let i = 0; i < size; i++) {
    setFunction(grid, 6, i, i % 2 === 0);
    setFunction(grid, i, 6, i % 2 === 0);
  }
  finder(grid, 3, 3);
  finder(grid, size - 4, 3);
  finder(grid, 3, size - 4);
  const spots = alignmentOf(version);
  const last = spots.length - 1;
  for (let i = 0; i < spots.length; i++) {
    for (let j = 0; j < spots.length; j++) {
      const isCorner =
        (i === 0 && (j === 0 || j === last)) || (i === last && j === 0);
      if (!isCorner) alignment(grid, spots[i], spots[j]);
    }
  }
  drawFormat(grid, 0);
  drawVersion(grid, version);
};

const dataCells = function* (grid) {
  const { size } = grid;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const isUp = ((right + 1) & 2) === 0;
        const y = isUp ? size - 1 - vert : vert;
        if (grid.lock[y][x] === 0) yield [x, y];
      }
    }
  }
};

const placeData = (grid, words) => {
  let index = 0;
  for (const [x, y] of dataCells(grid)) {
    if (index >= words.length * 8) break;
    grid.dark[y][x] = bitOf(words[index >>> 3], 7 - (index & 7));
    index++;
  }
};

const MASK_RULES = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

const applyMask = (grid, mask) => {
  const rule = MASK_RULES[mask];
  for (let y = 0; y < grid.size; y++) {
    for (let x = 0; x < grid.size; x++) {
      if (grid.lock[y][x] === 0 && rule(x, y)) grid.dark[y][x] ^= 1;
    }
  }
};

const copyGrid = (grid) => ({
  size: grid.size,
  dark: grid.dark.map((row) => row.slice()),
  lock: grid.lock,
});

const FINDER = [1, 0, 1, 1, 1, 0, 1];

const findFinder = (line, from) => {
  for (let i = from; i + FINDER.length <= line.length; i++) {
    if (FINDER.every((bit, j) => line[i + j] === bit)) return i;
  }
  return -1;
};

const isLight = (line, from, to) => {
  for (let i = Math.max(from, 0); i < Math.min(to, line.length); i++) {
    if (line[i] === 1) return false;
  }
  return true;
};

const finderPenalty = (line) => {
  let score = 0;
  let at = findFinder(line, 0);
  while (at !== -1) {
    const end = at + FINDER.length;
    const isEdge = at === 0 || end === line.length;
    const isClear = isLight(line, at - 4, at) || isLight(line, end, end + 4);
    if (isEdge || isClear) {
      score += PENALTY_FINDER;
      at = findFinder(line, end);
    } else {
      at = findFinder(line, at + 4);
    }
  }
  return score;
};

const linePenalty = (line) => {
  let score = 0;
  let run = 1;
  for (let i = 1; i <= line.length; i++) {
    if (i < line.length && line[i] === line[i - 1]) {
      run++;
      continue;
    }
    if (run >= 5) score += PENALTY_RUN + run - 5;
    run = 1;
  }
  return score + finderPenalty(line);
};

const penaltyOf = (dark) => {
  const size = dark.length;
  let score = 0;
  for (let y = 0; y < size; y++) score += linePenalty(Array.from(dark[y]));
  for (let x = 0; x < size; x++) {
    score += linePenalty(dark.map((row) => row[x]));
  }
  let count = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      count += dark[y][x];
      const isBlock =
        x + 1 < size &&
        y + 1 < size &&
        dark[y][x] === dark[y][x + 1] &&
        dark[y][x] === dark[y + 1][x] &&
        dark[y][x] === dark[y + 1][x + 1];
      if (isBlock) score += PENALTY_BLOCK;
    }
  }
  const percent = (count * 100) / (size * size);
  const steps = Math.floor(Math.abs(percent - 50) / 5);
  return score + steps * PENALTY_BALANCE;
};

const finished = (grid, mask) => {
  const out = copyGrid(grid);
  applyMask(out, mask);
  const view = { ...out, lock: out.lock.map((row) => row.slice()) };
  drawFormat(view, mask);
  return view.dark;
};

const bestMask = (grid) => {
  let best = { mask: 0, score: Infinity, dark: null };
  for (let mask = 0; mask < MASKS; mask++) {
    const dark = finished(grid, mask);
    const score = penaltyOf(dark);
    if (score < best.score) best = { mask, score, dark };
  }
  return best;
};

const encodeQr = (text, options = {}) => {
  const bytes = new TextEncoder().encode(text);
  const version = options.version ?? versionFor(bytes.length);
  const isVersion = Number.isInteger(version);
  if (!isVersion || version < MIN_VERSION || version > MAX_VERSION) {
    fail('qr/version');
  }
  if (bytes.length > capacityOf(version)) fail('qr/too-long');
  const words = interleave(dataBits(bytes, version), version);
  const grid = createGrid(17 + 4 * version);
  drawFunctions(grid, version);
  placeData(grid, words);
  const forced = options.mask;
  if (forced !== undefined && !(forced >= 0 && forced < MASKS)) {
    fail('qr/mask');
  }
  const picked =
    forced === undefined
      ? bestMask(grid)
      : { mask: forced, dark: finished(grid, forced) };
  const { mask, dark } = picked;
  return { version, mask, size: grid.size, rows: dark };
};

const formatMask = (rows) => {
  const size = rows.length;
  let a = 0;
  let b = 0;
  for (let i = 0; i < 15; i++) {
    if (i < 8) a |= rows[i < 6 ? i : i + 1][8] << i;
    else a |= rows[8][i === 8 ? 7 : 14 - i] << i;
    const bit = i < 8 ? rows[8][size - 1 - i] : rows[size - 15 + i][8];
    b |= bit << i;
  }
  const distance = (x) => x.toString(2).replaceAll('0', '').length;
  let best = -1;
  let errors = 4;
  for (let mask = 0; mask < MASKS; mask++) {
    const bits = formatBits(mask);
    const misses = Math.min(distance(bits ^ a), distance(bits ^ b));
    if (misses >= errors) continue;
    errors = misses;
    best = mask;
  }
  return best;
};

const evaluate = (coefficients, x) => {
  let value = 0;
  for (const coefficient of coefficients) {
    value = multiply(value, x) ^ coefficient;
  }
  return value;
};

const syndromesOf = (block, ecc) =>
  Array.from({ length: ecc }, (_, i) => evaluate(block, EXP[i]));

const divide = (a, b) => (a === 0 ? 0 : EXP[LOG[a] + 255 - LOG[b]]);

const locatorOf = (syndromes) => {
  const size = syndromes.length;
  const locator = new Uint8Array(size + 1);
  locator[0] = 1;
  let previous = locator.slice();
  let length = 0;
  let shift = 1;
  let scale = 1;
  for (let i = 0; i < size; i++) {
    let delta = syndromes[i];
    for (let j = 1; j <= length; j++) {
      delta ^= multiply(locator[j], syndromes[i - j]);
    }
    if (delta === 0) {
      shift++;
      continue;
    }
    const before = locator.slice();
    const factor = divide(delta, scale);
    for (let j = 0; j + shift < locator.length; j++) {
      locator[j + shift] ^= multiply(factor, previous[j]);
    }
    if (2 * length <= i) {
      length = i + 1 - length;
      previous = before;
      scale = delta;
      shift = 1;
    } else {
      shift++;
    }
  }
  return locator.slice(0, length + 1).reverse();
};

const correct = (block, ecc) => {
  const syndromes = syndromesOf(block, ecc);
  if (syndromes.every((value) => value === 0)) return true;
  const locator = locatorOf(syndromes);
  const count = locator.length - 1;
  if (count === 0 || count * 2 > ecc) return false;
  const offsets = [];
  for (let i = 0; i < block.length; i++) {
    if (evaluate(locator, EXP[255 - i]) === 0) offsets.push(i);
  }
  if (offsets.length !== count) return false;
  const matrix = offsets.map((_, i) => [
    ...offsets.map((offset) => EXP[(offset * i) % 255]),
    syndromes[i],
  ]);
  for (let i = 0; i < count; i++) {
    const pivot = matrix.findIndex((row, j) => j >= i && row[i] !== 0);
    if (pivot < 0) return false;
    [matrix[i], matrix[pivot]] = [matrix[pivot], matrix[i]];
    const scale = matrix[i][i];
    for (let j = i; j <= count; j++) matrix[i][j] = divide(matrix[i][j], scale);
    for (let j = 0; j < count; j++) {
      if (i === j) continue;
      const factor = matrix[j][i];
      for (let k = i; k <= count; k++) {
        matrix[j][k] ^= multiply(factor, matrix[i][k]);
      }
    }
  }
  for (let i = 0; i < count; i++) {
    block[block.length - 1 - offsets[i]] ^= matrix[i][count];
  }
  return syndromesOf(block, ecc).every((value) => value === 0);
};

const readWords = (rows, version, mask) => {
  const { ecc, sizes, data } = layoutOf(version);
  const grid = createGrid(rows.length);
  drawFunctions(grid, version);
  const words = new Uint8Array(data + ecc * sizes.length);
  const rule = MASK_RULES[mask];
  let at = 0;
  for (const [x, y] of dataCells(grid)) {
    if (at >= words.length * 8) break;
    const bit = rows[y][x] ^ Number(rule(x, y));
    words[at >>> 3] |= bit << (7 - (at & 7));
    at++;
  }
  const blocks = sizes.map((size) => new Uint8Array(size + ecc));
  at = 0;
  for (let i = 0; i < Math.max(...sizes); i++) {
    for (let j = 0; j < sizes.length; j++) {
      if (i < sizes[j]) blocks[j][i] = words[at++];
    }
  }
  for (let i = 0; i < ecc; i++) {
    for (let j = 0; j < sizes.length; j++) {
      blocks[j][sizes[j] + i] = words[at++];
    }
  }
  if (!blocks.every((block) => correct(block, ecc))) return null;
  return blocks.flatMap((block, i) => Array.from(block.subarray(0, sizes[i])));
};

const decodeQr = (rows) => {
  const version = (rows.length - 17) / 4;
  if (
    !Number.isInteger(version) ||
    version < MIN_VERSION ||
    version > MAX_VERSION
  ) {
    return null;
  }
  const mask = formatMask(rows);
  if (mask === -1) return null;
  const words = readWords(rows, version, mask);
  if (words === null) return null;
  let offset = 0;
  const read = (count) => {
    let value = 0;
    for (let i = 0; i < count; i++) {
      value = (value << 1) | bitOf(words[offset >>> 3], 7 - (offset & 7));
      offset++;
    }
    return value;
  };
  if (read(4) !== 0b0100) return null;
  const length = read(version < 10 ? 8 : 16);
  if (length === 0 || length > capacityOf(version)) return null;
  const bytes = Uint8Array.from({ length }, () => read(8));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
};

const qrSvg = (qr, options = {}) => {
  const { margin = MARGIN, label = 'QR code' } = options;
  const span = qr.size + margin * 2;
  const parts = [];
  for (let y = 0; y < qr.size; y++) {
    let x = 0;
    while (x < qr.size) {
      if (qr.rows[y][x] === 0) {
        x++;
        continue;
      }
      let end = x;
      while (end < qr.size && qr.rows[y][end] === 1) end++;
      parts.push(`M${x + margin} ${y + margin}h${end - x}v1h-${end - x}z`);
      x = end;
    }
  }
  const size = `viewBox="0 0 ${span} ${span}"`;
  const attrs = `${size} role="img" aria-label="${label}"`;
  const back = `<rect width="${span}" height="${span}" fill="#fff"/>`;
  const path = `<path d="${parts.join('')}" fill="#000"/>`;
  const head = `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}`;
  return `${head} shape-rendering="crispEdges">${back}${path}</svg>`;
};

export {
  MIN_VERSION,
  MAX_VERSION,
  capacityOf,
  alignmentOf,
  remainder,
  penaltyOf,
  encodeQr,
  decodeQr,
  qrSvg,
};
