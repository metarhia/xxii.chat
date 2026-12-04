'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const vectors = require('./fixtures/multi-device/canonical.json');

const load = () => import('../application/static/canonical.js');

const codeOf = (action) => {
  try {
    action();
  } catch (error) {
    return error.code;
  }
  return '';
};

test('canonical text sorts keys and parses back unchanged', async () => {
  const { canonicalText, parseCanonical } = await load();
  for (const { value } of vectors.accept) {
    const text = canonicalText(value);
    assert.deepEqual(parseCanonical(text), value);
    assert.equal(canonicalText(parseCanonical(text)), text);
  }
  const text = canonicalText({ b: 1, a: [true, false, null, 'x'] });
  assert.equal(text, '{"a":[true,false,null,"x"],"b":1}');
});

test('only quote, backslash and controls are escaped', async () => {
  const { canonicalText } = await load();
  const text = canonicalText({ s: 'a"\\\u0001\u001f\u007fé' });
  assert.equal(text, '{"s":"a\\"\\\\\\u0001\\u001f\u007fé"}');
});

test('rejects every noncanonical or malformed text', async () => {
  const { parseCanonical } = await load();
  for (const { text, error } of vectors.reject) {
    assert.equal(
      codeOf(() => parseCanonical(text)),
      error,
      text,
    );
  }
});

test('encoder refuses values outside the XCJ-1 value space', async () => {
  const { canonicalText } = await load();
  const cases = [
    [{ a: 1.5 }, 'canonical/number'],
    [{ a: -1 }, 'canonical/number'],
    [{ a: NaN }, 'canonical/number'],
    [{ a: 2 ** 53 }, 'canonical/number'],
    [{ a: undefined }, 'canonical/type'],
    [{ a: () => {} }, 'canonical/type'],
    [{ a: 1n }, 'canonical/type'],
    [{ a: new Date(0) }, 'canonical/type'],
    [{ a: new Map() }, 'canonical/type'],
    [{ a: '\ud800' }, 'canonical/surrogate'],
    [{ a: 'é' }, 'canonical/normalization'],
    [{ Bad: 1 }, 'canonical/key'],
    [{ a: [[[[[[1]]]]]] }, 'canonical/depth'],
  ];
  for (const [value, error] of cases) {
    assert.equal(
      codeOf(() => canonicalText(value)),
      error,
    );
  }
});

test('size is bounded for text, bytes and values', async () => {
  const { canonical, parseCanonical, utf8 } = await load();
  const value = { a: 'x'.repeat(100) };
  assert.equal(
    codeOf(() => canonical(value, 50)),
    'canonical/oversize',
  );
  const text = '{"a":"' + 'x'.repeat(100) + '"}';
  assert.equal(
    codeOf(() => parseCanonical(text, 50)),
    'canonical/oversize',
  );
  const bytes = utf8(text);
  assert.equal(
    codeOf(() => parseCanonical(bytes, 50)),
    'canonical/oversize',
  );
  assert.deepEqual(parseCanonical(bytes, 200), value);
});

test('invalid UTF-8 bytes are rejected', async () => {
  const { parseCanonical } = await load();
  const bytes = Uint8Array.of(0x7b, 0x22, 0x61, 0x22, 0x3a, 0xff, 0x7d);
  assert.equal(
    codeOf(() => parseCanonical(bytes)),
    'canonical/utf8',
  );
  assert.equal(
    codeOf(() => parseCanonical(5)),
    'canonical/type',
  );
});

test('base64url is strict', async () => {
  const { unb64u, b64u } = await load();
  for (const item of vectors.base64url) {
    const length = item.length ?? -1;
    const run = () => unb64u(item.text, length);
    const error = item.valid ? '' : codeOf(run);
    if (item.valid) assert.equal(b64u(run()), item.text);
    else assert.match(error, /^base64url\//, item.text);
  }
  const bytes = Uint8Array.from({ length: 70000 }, (_, i) => i % 251);
  assert.deepEqual(unb64u(b64u(bytes)), bytes);
});

test('hex is strict lowercase with exact length', async () => {
  const { hex, unhex } = await load();
  assert.equal(hex(Uint8Array.of(0, 15, 255)), '000fff');
  assert.deepEqual(unhex('000fff', 3), Uint8Array.of(0, 15, 255));
  assert.equal(
    codeOf(() => unhex('000FFF')),
    'hex/invalid',
  );
  assert.equal(
    codeOf(() => unhex('0')),
    'hex/invalid',
  );
  assert.equal(
    codeOf(() => unhex('00', 2)),
    'hex/length',
  );
});

test('domain separation prefixes are fixed and closed', async () => {
  const { prefix, signedBytes, utf8, concat, canonical } = await load();
  assert.deepEqual(prefix('device'), utf8('xxii/v1/device\0'));
  assert.equal(
    codeOf(() => prefix('other')),
    'purpose/unknown',
  );
  assert.equal(
    codeOf(() => prefix('__proto__')),
    'purpose/unknown',
  );
  const body = { a: 1 };
  const expected = concat(prefix('event'), canonical(body));
  assert.deepEqual(signedBytes('event', body), expected);
  assert.notDeepEqual(signedBytes('device', body), expected);
});

test('user text rejects controls and bidirectional marks', async () => {
  const { isUserText } = await load();
  assert.equal(isUserText('Laptop', 64, 32), true);
  assert.equal(isUserText('тест', 8, 32), true);
  assert.equal(isUserText('тест', 7, 32), false);
  assert.equal(isUserText('a'.repeat(33), 64, 32), false);
  assert.equal(isUserText('', 64, 32), false);
  const marks = [0x0, 0x85, 0x7f, 0x2028, 0x202e];
  for (const mark of marks) {
    const bad = 'a' + String.fromCodePoint(mark);
    assert.equal(isUserText(bad, 64, 32), false);
  }
  const mark = 'a' + String.fromCodePoint(0x200e) + 'b';
  assert.equal(isUserText(mark, 64, 32), false);
  assert.equal(isUserText('é', 64, 32), false);
  assert.equal(isUserText('\ud800', 64, 32), false);
});
