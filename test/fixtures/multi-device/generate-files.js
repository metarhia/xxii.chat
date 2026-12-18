'use strict';

const fs = require('node:fs');
const path = require('node:path');

const STATIC = '../../../application/static/';
const SIZE = 2500;

const bytesOf = (value, length) => new Uint8Array(length).fill(value);

const contentOf = () => {
  const bytes = new Uint8Array(SIZE);
  for (let i = 0; i < SIZE; i++) bytes[i] = (i * 31 + 7) & 255;
  return bytes;
};

const load = async () => ({
  canonical: await import(`${STATIC}canonical.js`),
  manifests: await import(`${STATIC}file-manifest.js`),
  chunks: await import(`${STATIC}file-chunks.js`),
  details: await import(`${STATIC}file-details.js`),
});

const fileOf = async (lib, fileKey) => {
  const { b64u } = lib.canonical;
  const plaintext = contentOf();
  const sealed = await lib.chunks.sealChunk({ fileKey, index: 0, plaintext });
  const chunks = [{ id: sealed.id, plain: sealed.plain }];
  const manifest = lib.manifests.createManifest({ length: SIZE, chunks });
  const stored = await lib.manifests.sealManifest({ fileKey, manifest });
  const details = lib.details.createDetails({
    name: 'fixture.mp4',
    mime: 'video/mp4',
    duration: 1500,
    chapters: [{ at: 0, title: 'Start' }],
  });
  const shown = await lib.details.sealDetails({ fileKey, details });
  return {
    manifest,
    manifestId: stored.id,
    manifestText: stored.text,
    chunks: [b64u(sealed.bytes)],
    details,
    detailsId: shown.id,
    detailsText: shown.text,
  };
};

const generate = async () => {
  const lib = await load();
  const fileKey = bytesOf(9, 32);
  return {
    fileKey: lib.canonical.hex(fileKey),
    content: lib.canonical.b64u(contentOf()),
    sealed: await fileOf(lib, fileKey),
    open: await fileOf(lib, null),
  };
};

const main = async () => {
  const file = path.join(__dirname, 'file.json');
  fs.writeFileSync(file, `${JSON.stringify(await generate(), null, 2)}\n`);
};

if (require.main === module) main();

module.exports = { generate };
