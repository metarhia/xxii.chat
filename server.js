'use strict';

process.env.UV_THREADPOOL_SIZE ??= '64';

const fs = require('node:fs');
const path = require('node:path');
const { describeRelease } = require('./release-assets.js');
const { RELEASE_URL } = require('./application/static/release-contract.js');

const root = path.join(__dirname, 'application/static');
const releasePath = path.join(root, RELEASE_URL);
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
