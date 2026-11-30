'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const describeRelease = (root) => {
  const names = fs
    .readdirSync(root)
    .filter(
      (name) =>
        /\.(?:js|css|html|png|ico|svg)$/.test(name) || name === 'manifest.json',
    );
  const assets = Object.fromEntries(
    names.sort().map((name) => {
      const data = fs.readFileSync(path.join(root, name));
      const hash = createHash('sha256').update(data).digest('base64');
      return [`/${name}`, `sha256-${hash}`];
    }),
  );
  const id = createHash('sha256').update(JSON.stringify(assets)).digest('hex');
  return { id, assets };
};

module.exports = { describeRelease };
