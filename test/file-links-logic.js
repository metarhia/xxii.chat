'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const load = () => import('../application/static/file-links.js');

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
  const token = links.newToken();
  const link = { blob: BLOB, token, key: KEY, details: DETAILS };
  const url = links.linkUrlOf(link);
  assert.equal(url, `/watch.html#${BLOB}.${token}.${KEY}.${DETAILS}`);
  const parsed = links.parseLink(new URL(url, 'https://x.test').hash);
  assert.deepEqual(parsed, link);
  const hash = await links.tokenHashOf(token);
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
  const links = await load();
  assert.equal(await links.tokenHashOf(TOKEN), TOKEN_HASH);
  assert.equal(nodeLinks().hashOf(TOKEN), TOKEN_HASH);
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

test('the client stores only the hash and withdraws by it', async () => {
  const links = await load();
  const calls = [];
  const files = {
    link: async (args) => {
      calls.push(['link', args]);
      return { hash: args.hash, created: 5 };
    },
    links: async (args) => {
      calls.push(['links', args]);
      return { links: [], next: '' };
    },
    unlink: async (args) => {
      calls.push(['unlink', args]);
      return true;
    },
  };
  const client = links.createLinkClient({ files });
  const made = await client.create({
    blob: BLOB,
    operation: OPERATION,
    key: KEY,
  });
  const { token } = links.parseLink(made.url.split('#')[1]);
  const [[, sent]] = calls;
  assert.deepEqual(sent, {
    digest: BLOB,
    operation: OPERATION,
    hash: await links.tokenHashOf(token),
  });
  assert.ok(!JSON.stringify(calls).includes(token));
  assert.ok(!JSON.stringify(calls).includes(KEY));
  await client.list();
  assert.equal(await client.withdraw(made.hash), true);
  assert.deepEqual(calls.at(-1), ['unlink', { hash: made.hash }]);
});

test('link pages and withdrawals reject bad arguments locally', async () => {
  const { createLinkClient } = await load();
  const calls = [];
  const send = async (args) => calls.push(args);
  const client = createLinkClient({ files: { links: send, unlink: send } });
  const invalid = { code: 'files/invalid' };
  for (const limit of [0, 1.5, 257]) {
    await assert.rejects(client.list({ limit }), invalid);
  }
  await assert.rejects(client.list({ after: `${TOKEN_HASH}x` }), invalid);
  await assert.rejects(client.withdraw(''), invalid);
  assert.deepEqual(calls, []);
  await client.list({ after: TOKEN_HASH, limit: 256 });
  assert.deepEqual(calls, [{ after: TOKEN_HASH, limit: 256 }]);
});
