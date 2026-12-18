import {
  alignmentOf,
  capacityOf,
  encodeQr,
  MAX_VERSION,
  remainder,
} from './qr.js';
import { fail, utf8 } from './canonical.js';

const VERSION = 26;
const VERSION_BITS = 0x1afab;
const SIZE = 17 + 4 * VERSION;
const DATA = 1062;
const SHORT = 19;
const BLOCKS = 23;
const ECC = 28;

const wordsOf = (bytes) => {
  const length = bytes.length;
  if (length > DATA - 3) fail('qr/too-long');
  const data = [0x40 | (length >> 12), length >> 4];
  let last = length;
  for (const byte of bytes) {
    data.push(((last & 15) << 4) | (byte >> 4));
    last = byte;
  }
  data.push((last & 15) << 4);
  for (let i = 0; data.length < DATA; i++) data.push(i % 2 ? 17 : 236);
  const blocks = Array.from({ length: BLOCKS }, (_, i) =>
    data.splice(0, i < SHORT ? 46 : 47),
  );
  const parity = blocks.map((block) => remainder(block, ECC));
  const words = [];
  for (const group of [blocks, parity]) {
    for (let i = 0; i < group.at(-1).length; i++) {
      for (const block of group) if (i < block.length) words.push(block[i]);
    }
  }
  return words;
};

const patterns = () => {
  const rows = Array.from({ length: SIZE }, () => new Uint8Array(SIZE).fill(2));
  const { rows: sample, size } = encodeQr('M', { mask: 0 });
  for (let i = 0; i < SIZE; i++) rows[6][i] = rows[i][6] = 1 - (i % 2);
  for (let i = 0; i < 9; i++) {
    rows[i].set(sample[i].slice(0, 9));
    rows[i].set(sample[i].slice(-8), SIZE - 8);
    if (i < 8) rows[SIZE - 8 + i].set(sample[size - 8 + i].slice(0, 9));
  }
  for (let i = 0; i < 18; i++) {
    const x = SIZE - 11 + (i % 3);
    const y = Math.floor(i / 3);
    rows[x][y] = rows[y][x] = (VERSION_BITS >> i) & 1;
  }
  const centers = alignmentOf(VERSION);
  for (const y of centers) {
    for (const x of centers) {
      if (
        (x === 6 && (y === 6 || y === SIZE - 7)) ||
        (y === 6 && x === SIZE - 7)
      ) {
        continue;
      }
      for (let i = -2; i <= 2; i++) {
        for (let j = -2; j <= 2; j++) {
          const distance = Math.max(Math.abs(i), Math.abs(j));
          rows[y + i][x + j] = Number(distance !== 1);
        }
      }
    }
  }
  return rows;
};

const visit = (rows, bitAt) => {
  let bit = 0;
  for (let right = SIZE - 1; right > 0; right -= 2) {
    if (right === 6) right--;
    for (let i = 0; i < SIZE; i++) {
      const y = (right + 1) & 2 ? i : SIZE - i - 1;
      for (const x of [right, right - 1]) {
        if (rows[y][x] !== 2) continue;
        bitAt(x, y, bit++, Number((x + y) % 2 === 0));
      }
    }
  }
};

const invitationQr = (link) => {
  const bytes = utf8(link);
  if (bytes.length <= capacityOf(MAX_VERSION)) return encodeQr(link);
  const words = wordsOf(bytes);
  const rows = patterns();
  visit(rows, (x, y, bit, mask) => {
    const value = (words[bit >> 3] >> (7 - (bit & 7))) & 1;
    rows[y][x] = value ^ mask;
  });
  return { rows, size: SIZE, version: VERSION, mask: 0 };
};

const readInvitationImage = ({ data, width, height }) => {
  const dark = (x, y) => {
    const i = (y * width + x) * 4;
    return data[i + 3] > 127 && data[i + 1] < 128;
  };
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!dark(x, y)) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  const dx = (right + 1 - left) / SIZE;
  const dy = (bottom + 1 - top) / SIZE;
  if (dx < 1 || dy < 1) return null;
  const words = new Uint8Array(DATA + BLOCKS * ECC);
  visit(patterns(), (x, y, bit, mask) => {
    const col = Math.floor(left + (x + 0.5) * dx);
    const row = Math.floor(top + (y + 0.5) * dy);
    const value = Number(dark(col, row)) ^ mask;
    words[bit >> 3] |= value << (7 - (bit & 7));
  });
  const bytes = [];
  for (let i = 0; i < BLOCKS; i++) {
    for (let j = 0; j < 46; j++) bytes.push(words[j * BLOCKS + i]);
    if (i >= SHORT) bytes.push(words[46 * BLOCKS + i - SHORT]);
  }
  if (bytes[0] >> 4 !== 4) return null;
  const size = ((bytes[0] & 15) << 12) | (bytes[1] << 4) | (bytes[2] >> 4);
  if (size < 1 || size > DATA - 3) return null;
  const text = Uint8Array.from(
    { length: size },
    (_, i) => (bytes[i + 2] << 4) | (bytes[i + 3] >> 4),
  );
  if (!wordsOf(text).every((value, i) => words[i] === value)) return null;
  return new TextDecoder().decode(text);
};

export { invitationQr, readInvitationImage };
