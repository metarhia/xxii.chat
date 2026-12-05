'use strict';

const fs = require('node:fs');
const path = require('node:path');

const STATIC = '../../../application/static/';
const USER = 'ab'.repeat(32);
const KEY_ID = 'AQEBAQEBAQEBAQEBAQEBAQ';
const FILE_ID = 'AgICAgICAgICAgICAgICAg';
const CHUNK_SIZE = 1024;
const SIZE = 2500;

const bytesOf = (value, length) => new Uint8Array(length).fill(value);

const contentOf = () => {
  const bytes = new Uint8Array(SIZE);
  for (let i = 0; i < SIZE; i++) bytes[i] = (i * 31 + 7) & 255;
  return bytes;
};

const load = async () => ({
  canonical: await import(STATIC + 'canonical.js'),
  keyring: await import(STATIC + 'keyring.js'),
  scopes: await import(STATIC + 'scopes.js'),
  manifests: await import(STATIC + 'file-manifest.js'),
  chunks: await import(STATIC + 'file-chunks.js'),
});

const generate = async () => {
  const lib = await load();
  const { b64u } = lib.canonical;
  const scope = lib.scopes.personalScope(USER);
  const keyring = lib.keyring.createKeyring();
  const key = bytesOf(9, 32);
  await keyring.add({ scope, owner: USER, epoch: 0, keyId: KEY_ID, key });
  const salt = bytesOf(3, 16);
  const key0 = { owner: USER, epoch: 0, keyId: KEY_ID };
  const file = { scope, key: key0, fileId: FILE_ID, salt: b64u(salt) };
  const content = contentOf();
  const chunks = [];
  const bodies = [];
  for (let at = 0; at < SIZE; at += CHUNK_SIZE) {
    const plaintext = content.subarray(at, at + CHUNK_SIZE);
    const index = chunks.length;
    const args = { keyring, file, index, plaintext };
    const sealed = await lib.chunks.sealChunk(args);
    chunks.push({ id: sealed.id, plain: sealed.plain });
    bodies.push(b64u(sealed.bytes));
  }
  const manifest = await lib.manifests.createManifest({
    ...file,
    salt,
    length: SIZE,
    chunkSize: CHUNK_SIZE,
    media: { name: 'fixture.bin', mime: 'application/octet-stream' },
    chunks,
    at: 1700000000000,
  });
  const options = { keyring, manifest, salt: bytesOf(4, 16) };
  const sealed = await lib.manifests.sealManifest(options);
  return {
    scope,
    owner: USER,
    keyId: KEY_ID,
    epoch: 0,
    key: lib.canonical.hex(key),
    content: b64u(contentOf()),
    manifestId: sealed.id,
    manifestText: sealed.text,
    manifest,
    chunks: bodies,
  };
};

const main = async () => {
  const file = path.join(__dirname, 'file.json');
  fs.writeFileSync(file, JSON.stringify(await generate(), null, 2) + '\n');
};

if (require.main === module) main();

module.exports = { generate };
