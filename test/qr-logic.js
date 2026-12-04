'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const fixture = require('./fixtures/multi-device/qr.json');

const load = () => import('../application/static/qr.js');

const rowsOf = (item) => {
  const bits = [...item.hex]
    .map((digit) => parseInt(digit, 16).toString(2).padStart(4, '0'))
    .join('')
    .slice(0, item.size * item.size);
  const rows = [];
  for (let y = 0; y < item.size; y++) {
    rows.push(bits.slice(y * item.size, (y + 1) * item.size));
  }
  return rows;
};

const textOf = (qr) => qr.rows.map((row) => row.join(''));

const codeOf = (task) => {
  try {
    task();
  } catch (error) {
    return error.code;
  }
  return '';
};

test('QR matrices equal the reference encoders bit for bit', async () => {
  const { encodeQr } = await load();
  assert.ok(fixture.source.includes('qrcode'));
  assert.ok(fixture.source.includes('segno'));
  for (const item of fixture.items) {
    const forced = encodeQr(item.text, { mask: item.mask });
    assert.equal(forced.version, item.version, item.text.slice(0, 12));
    assert.deepEqual(textOf(forced), rowsOf(item), `v${item.version}`);
  }
});

test('capacity of every version matches the byte-mode limit', async () => {
  const { encodeQr, capacityOf, MIN_VERSION, MAX_VERSION } = await load();
  const known = [14, 26, 42, 62, 84, 106, 122, 152, 180, 213];
  known.push(251, 287, 331, 362, 412, 450, 504, 560, 624, 666);
  for (let v = MIN_VERSION; v <= MAX_VERSION; v++) {
    assert.equal(capacityOf(v), known[v - 1], `capacity ${v}`);
    const full = 'x'.repeat(capacityOf(v));
    assert.equal(encodeQr(full).version, v);
    if (v === 1) continue;
    const above = 'x'.repeat(capacityOf(v - 1) + 1);
    assert.equal(encodeQr(above).version, v);
  }
  assert.equal(
    codeOf(() => encodeQr('x'.repeat(667))),
    'qr/too-long',
  );
});

test('Reed-Solomon remainder matches the published vector', async () => {
  const { remainder } = await load();
  const data = [32, 65, 205, 69, 41, 220, 46, 128, 236];
  const expected = [42, 159, 74, 221, 244, 169, 239, 150, 138, 70, 237];
  expected.push(85, 224, 96, 74, 219, 61);
  assert.deepEqual([...remainder(data, 17)], expected);
});

test('alignment pattern centers follow the standard table', async () => {
  const { alignmentOf } = await load();
  const table = new Map([
    [1, []],
    [2, [6, 18]],
    [6, [6, 34]],
    [7, [6, 22, 38]],
    [10, [6, 28, 50]],
    [14, [6, 26, 46, 66]],
    [15, [6, 26, 48, 70]],
    [20, [6, 34, 62, 90]],
  ]);
  for (const [version, centers] of table) {
    assert.deepEqual(alignmentOf(version), centers, `version ${version}`);
  }
});

test('the chosen mask has the lowest penalty and is reproducible', async () => {
  const { encodeQr, penaltyOf } = await load();
  const text = 'xxii1:' + 'AbC-_09'.repeat(30);
  const auto = encodeQr(text);
  assert.deepEqual(textOf(encodeQr(text)), textOf(auto));
  const best = penaltyOf(auto.rows);
  for (let mask = 0; mask < 8; mask++) {
    const other = encodeQr(text, { mask });
    assert.ok(penaltyOf(other.rows) >= best, `mask ${mask}`);
  }
});

const formatOf = (qr) => {
  const get = (x, y) => qr.rows[y][x];
  let bits = 0;
  for (let i = 0; i <= 5; i++) bits |= get(8, i) << i;
  bits |= get(8, 7) << 6;
  bits |= get(8, 8) << 7;
  bits |= get(7, 8) << 8;
  for (let i = 9; i < 15; i++) bits |= get(14 - i, 8) << i;
  return bits ^ 0x5412;
};

test('format and version info decode to level M and the mask', async () => {
  const { encodeQr } = await load();
  for (const text of ['a', 'b'.repeat(150), 'c'.repeat(400)]) {
    const qr = encodeQr(text);
    const data = formatOf(qr) >> 10;
    assert.equal(data >> 3, 0);
    assert.equal(data & 7, qr.mask);
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    assert.equal(formatOf(qr), (data << 10) | rem);
    assert.equal(qr.rows[qr.size - 8][8], 1);
    if (qr.version >= 7) {
      let info = 0;
      for (let i = 0; i < 18; i++) {
        const a = qr.size - 11 + (i % 3);
        info |= qr.rows[Math.floor(i / 3)][a] << i;
      }
      assert.equal(info >> 12, qr.version);
    }
  }
});

test('finder patterns and timing lines are in place', async () => {
  const { encodeQr } = await load();
  const qr = encodeQr('timing');
  const at = (x, y) => qr.rows[y][x];
  for (const [ox, oy] of [
    [0, 0],
    [qr.size - 7, 0],
    [0, qr.size - 7],
  ]) {
    for (let d = 0; d < 7; d++) {
      assert.equal(at(ox + d, oy), 1);
      assert.equal(at(ox + d, oy + 6), 1);
      assert.equal(at(ox, oy + d), 1);
      assert.equal(at(ox + 6, oy + d), 1);
    }
    assert.equal(at(ox + 3, oy + 3), 1);
    assert.equal(at(ox + 1, oy + 1), 0);
  }
  for (let i = 8; i < qr.size - 8; i++) {
    assert.equal(at(i, 6), i % 2 === 0 ? 1 : 0);
    assert.equal(at(6, i), i % 2 === 0 ? 1 : 0);
  }
});

test('UTF-8 text is encoded as bytes and bad options fail', async () => {
  const { encodeQr } = await load();
  const text = 'тест ☃';
  const bytes = new TextEncoder().encode(text).length;
  assert.ok(bytes > text.length);
  assert.equal(encodeQr(text).version, 1);
  assert.equal(
    codeOf(() => encodeQr('a', { mask: 8 })),
    'qr/mask',
  );
  assert.equal(
    codeOf(() => encodeQr('a', { version: 21 })),
    'qr/version',
  );
  assert.equal(
    codeOf(() => encodeQr('a'.repeat(300), { version: 5 })),
    'qr/too-long',
  );
});

test('SVG output has one path with quiet zone and no scripts', async () => {
  const { encodeQr, qrSvg } = await load();
  const qr = encodeQr('svg');
  const svg = qrSvg(qr, { label: 'Invite' });
  const span = qr.size + 8;
  assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'));
  assert.ok(svg.includes(`viewBox="0 0 ${span} ${span}"`));
  assert.ok(svg.includes('aria-label="Invite"'));
  assert.equal(svg.match(/<path /g).length, 1);
  assert.ok(!svg.includes('<script'));
  let dark = 0;
  for (const row of qr.rows) for (const bit of row) dark += bit;
  const cells = [...svg.matchAll(/h(\d+)v1/g)].reduce((s, m) => s + +m[1], 0);
  assert.equal(cells, dark);
});

test('scan rotated images and correct damaged QR modules', async () => {
  const { encodeQr, decodeQr } = await load();
  const { scanQrImage } = await import('../application/static/qr-image.js');
  const text = 'https://localhost/#pair=' + 'AbC-_123'.repeat(28);
  const { rows, size } = encodeQr(text);
  rows[size - 1][size - 1] ^= 1;
  rows[size - 6][size - 2] ^= 1;
  assert.equal(decodeQr(rows), text);
  const width = 480;
  const center = width / 2;
  const data = new Uint8ClampedArray(width * width * 4).fill(255);
  const theta = Math.PI / 5;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  for (let y = 0; y < width; y++) {
    for (let x = 0; x < width; x++) {
      const dx = x - center;
      const dy = y - center;
      const col = Math.floor((cos * dx + sin * dy) / 5 + size / 2);
      const row = Math.floor((cos * dy - sin * dx) / 5 + size / 2);
      if (!rows[row]?.[col]) continue;
      const at = (y * width + x) * 4;
      data.fill(0, at, at + 3);
    }
  }
  assert.equal(scanQrImage({ data, width, height: width }), text);
});
