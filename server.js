'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { describeRelease } = require('./release-assets.js');

const root = path.join(__dirname, 'application/static');
const releasePath = path.join(root, '.release.json');
const descriptor = JSON.stringify(describeRelease(root));
if (
  !fs.existsSync(releasePath) ||
  fs.readFileSync(releasePath, 'utf8') !== descriptor
) {
  const pending = path.join(
    __dirname,
    `application/tmp/release-${process.pid}`,
  );
  fs.writeFileSync(pending, descriptor);
  fs.renameSync(pending, releasePath);
}

require('impress');
