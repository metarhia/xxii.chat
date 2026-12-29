'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const load = () => import('../application/static/file-links.js');
const loadIds = () => import('../application/static/ids.js');

const nodeLinks = () => {
  const file = path.join(__dirname, '../application/domain/links.js');
  const source = fs.readFileSync(file, 'utf8');
  const sandbox = { lib: { shared: {} }, node: { crypto }, Buffer };
  return vm.runInNewContext(source, sandbox, { filename: file });
};

const TOKEN = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const TOKEN_HASH = 'Yw3NKWbEM2aRElRIu7JbT_QSpJxzLbLIq8G4WBvXEN0';

const BLOB = 'ab'.repeat(32);
const DETAILS = 'cd'.repeat(32);
const KEY = `${'K'.repeat(42)}A`;
const OPEN = `chat:open:${'A'.repeat(22)}`;
const OPERATION = `${'E'.repeat(21)}A`;

test('a link keeps the token after the hash, the node its hash', async () => {
  const links = await load();
  const { newToken, tokenHashOf } = await loadIds();
  const token = newToken();
  const link = { blob: BLOB, token, key: KEY, details: DETAILS };
  const url = links.linkUrlOf(link);
  assert.equal(url, `/watch.html#${BLOB}.${token}.${KEY}.${DETAILS}`);
  const parsed = links.parseLink(new URL(url, 'https://x.test').hash);
  assert.deepEqual(parsed, link);
  const hash = await tokenHashOf(token);
  assert.equal(hash, nodeLinks().hashOf(token));
  const open = links.linkUrlOf({ blob: BLOB, token, key: '' });
  assert.deepEqual(links.parseLink(open.split('#')[1]), {
    blob: BLOB,
    token,
    key: '',
    details: '',
  });
  for (const bad of [
    `${BLOB}.${token}`,
    `${BLOB}.${token}.${KEY}.${DETAILS}.x`,
    `${BLOB}.short.${KEY}.`,
    `${'x'.repeat(64)}.${token}.${KEY}.`,
    `${BLOB}.${token}.bad.`,
  ]) {
    assert.equal(links.parseLink(bad), null);
  }
  assert.throws(() => links.linkUrlOf({ blob: BLOB, token: 'x', key: '' }), {
    code: 'files/invalid',
  });
});

test('the device and the node hash a token alike', async () => {
  const { tokenHashOf } = await loadIds();
  assert.equal(await tokenHashOf(TOKEN), TOKEN_HASH);
  assert.equal(nodeLinks().hashOf(TOKEN), TOKEN_HASH);
});

test('a damaged token has no hash', async () => {
  const { tokenHashOf } = await loadIds();
  const damaged = {
    'base64url/type': [undefined, null, 1],
    'base64url/invalid': [`${TOKEN}=`, `${TOKEN.slice(1)}+`, 'token!'],
    'base64url/length': ['', 'AAAA', TOKEN.slice(0, 40), 'A'.repeat(44)],
    'base64url/non-canonical': [`${TOKEN.slice(0, 42)}9`],
  };
  for (const [code, tokens] of Object.entries(damaged)) {
    for (const token of tokens) {
      await assert.rejects(tokenHashOf(token), { code }, String(token));
    }
  }
});

test('an open chat file is watched by its entry without a token', async () => {
  const links = await load();
  const url = links.chatUrlOf({
    chat: OPEN,
    operation: OPERATION,
    blob: BLOB,
  });
  const { search } = new URL(url, 'https://x.test');
  assert.deepEqual(links.parseChatUrl(search), {
    chat: OPEN,
    operation: OPERATION,
    blob: BLOB,
    details: '',
  });
  assert.equal(links.parseChatUrl('?chat=x&message=y&blob=z'), null);
});
