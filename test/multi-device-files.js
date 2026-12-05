'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createReadStream } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');

const harness = require('./harness.js');
const kit = require('./fixtures/multi-device/pairing-kit.js');

const { ORIGIN, launch, startCallServer } = harness;
const { PEERS, READY, DIALOG, installation, click } = kit;
const { approve, isUser, isUpstream, userOf } = kit;
const { prefix } = require('../application/static/canonical.js');
const { DEFAULT_CHUNK } = require('../application/static/file-manifest.js');

const MARKER = 'PLAINTEXT-MARKER-of-a-private-clip';
const LENGTH = 50 * 1024 * 1024 + 4321;
const RECORDING = 3 * 1024 * 1024 + 99;
const PERSONAL_READY = `const state = await app.api.personal.state();
  return state.state === 'ready' && state.keys.keys > 0;`;
const FILES = 'app.api.protectedfiles';

const generate = (seed, length) => {
  const out = new Uint8Array(length);
  let x = seed >>> 0 || 1;
  for (let i = 0; i < length; i++) {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    out[i] = x & 255;
  }
  out.set(new TextEncoder().encode(MARKER), 0);
  return out;
};

const PAGE_GENERATE = `const generate = ${generate.toString()};
  const MARKER = ${JSON.stringify(MARKER)};`;

const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

const filesOf = async (directory) => {
  const options = { recursive: true, withFileTypes: true };
  const entries = await fs.readdir(directory, options);
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
};

const scan = async (file) => {
  const needles = [Buffer.from(MARKER), Buffer.from('clip.mp4')];
  const overlap = Math.max(...needles.map(({ length }) => length)) - 1;
  const hash = crypto.createHash('sha256').update(prefix('file-blob'));
  const raw = crypto.createHash('sha256');
  let tail = Buffer.alloc(0);
  let size = 0;
  try {
    for await (const chunk of createReadStream(file)) {
      const bytes = Buffer.concat([tail, chunk]);
      for (const needle of needles) {
        assert.equal(bytes.includes(needle), false, file);
      }
      hash.update(chunk);
      raw.update(chunk);
      size += chunk.length;
      tail = bytes.subarray(Math.max(0, bytes.length - overlap));
    }
    return { digest: hash.digest('hex'), raw: raw.digest('hex'), size };
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
};

const checkServer = async (directory) => {
  const files = await filesOf(directory);
  const root = path.join(directory, 'globalstorage');
  const records = path.join(root, 'records') + path.sep;
  const scanned = new Map();
  for (const file of files) scanned.set(file, await scan(file));
  let total = 0;
  const blobs = new Set();
  for (const file of files) {
    if (
      !file.startsWith(records) ||
      !/^[a-f0-9-]{36}\.json$/.test(path.basename(file))
    ) {
      continue;
    }
    const { meta, state } = JSON.parse(await fs.readFile(file, 'utf8'));
    if (meta.entity !== 'opaque-blob' || meta.deleted) {
      continue;
    }
    const { opaqueId, binary } = state;
    const { digest, namespace, size } = binary;
    assert.match(meta.scope, /^local:opaque-blobs:[a-f0-9]{64}$/);
    assert.equal(namespace, 'opaque-' + meta.scope.split(':').at(-1));
    assert.equal(meta.sync, 'local');
    const folder = path.join(root, 'binaries', namespace);
    const sealed = path.join(folder, 'sealed', `${digest}.json`);
    const description = JSON.parse(await fs.readFile(sealed, 'utf8'));
    assert.equal(description.manifest.digest, digest);
    assert.equal(description.manifest.size, size);
    const stored = path.join(folder, 'bodies', `${description.body}.bin`);
    assert.deepEqual(
      scanned.get(stored),
      {
        size,
        digest: opaqueId,
        raw: digest,
      },
      stored,
    );
    if (blobs.has(stored)) continue;
    blobs.add(stored);
    total += size;
  }
  assert.ok(
    blobs.size >= Math.ceil(LENGTH / DEFAULT_CHUNK),
    `${blobs.size} blobs`,
  );
  assert.ok(total >= LENGTH, `${total} ciphertext bytes`);
};

const resultOf = async (tab, body, timeout) => {
  await tab.run(`
    globalThis.__xxiiFileResult = null;
    (async () => { ${body} })().then(
      (value) => { globalThis.__xxiiFileResult = { value }; },
      (error) => { globalThis.__xxiiFileResult = { error: error.message }; },
    );
    return true;
  `);
  await tab.wait('return Boolean(globalThis.__xxiiFileResult);', timeout);
  const result = await tab.run('return globalThis.__xxiiFileResult;');
  assert.equal(result.error, undefined, result.error);
  return result.value;
};

const disconnect = async (browser, tab) => {
  const { targetInfo } = await browser.request('Target.getTargetInfo', {}, tab);
  const { browserContextId } = targetInfo;
  assert.ok(browserContextId);
  await browser.request('Target.disposeBrowserContext', { browserContextId });
  const { browserContextIds } = await browser.request(
    'Target.getBrowserContexts',
  );
  assert.ok(!browserContextIds.includes(browserContextId));
};

const link = async (a, b, before) => {
  const admin = await a.open(`${ORIGIN}/`);
  await admin.wait(READY, 60000);
  await admin.wait(PERSONAL_READY, 60000);
  await admin.run(`app.openPairing('link'); return true;`);
  await admin.wait(`return ${DIALOG}.querySelector('[data-p="link"]')
    ?.value.includes('#pair=');`);
  const text = await admin.run(
    `return ${DIALOG}.querySelector('[data-p="link"]').value;`,
  );
  const joiner = await b.open(text);
  await joiner.wait(READY, 60000);
  await joiner.wait(`return ${DIALOG}?.isOpen === true;`);
  await joiner.run(click('[data-act="join"]'));
  await approve(joiner, admin);
  await approve(admin, joiner);
  const { userId } = before;
  await joiner.wait(isUser(userId), 60000);
  await joiner.wait(isUpstream(userId), 60000);
  await admin.wait(
    `return (await app.api.identity.membership()).devices.length === 2;`,
  );
  await joiner.wait(PERSONAL_READY, 90000);
  return { admin, joiner };
};

const rangeOf = (url, start, end) => `
  const reply = await fetch(${JSON.stringify(url)},
    { headers: { Range: 'bytes=${start}-${end}' } });
  const bytes = new Uint8Array(await reply.arrayBuffer());
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return { status: reply.status, range: reply.headers.get('Content-Range'),
    base64: btoa(binary) };`;

const clickAt = (selector) =>
  `document.querySelector(${JSON.stringify(selector)}).click(); return true;`;

const itemOf = (fileId) => `(await ${FILES}.list()).items.find(
  (item) => item.fileId === ${JSON.stringify(fileId)})`;

test(
  'protected files move between devices without the creator online',
  { timeout: 900000 },
  async (t) => {
    const environment = { XXII_PERSIST_PRIVATE_CIPHERTEXT: '1' };
    const server = await startCallServer(t, environment);
    const browser = await launch(t, []);
    const a = await installation(t, browser, PEERS[0]);
    const b = await installation(t, browser, PEERS[1]);
    const probe = await a.open(`${ORIGIN}/`);
    await probe.wait(READY, 60000);
    const before = await userOf(probe);
    await probe.run(`app.api.personal.state();`);
    const { admin, joiner } = await link(a, b, before);
    const bytes = generate(7, LENGTH);
    let added = null;

    await t.test('a 50 MiB file is sealed and uploaded', async () => {
      added = await resultOf(
        admin,
        `${PAGE_GENERATE}
        const { addProtectedFile } = await import('/file-client.js');
        const bytes = generate(7, ${LENGTH});
        const blob = new Blob([bytes], { type: 'video/mp4' });
        return addProtectedFile(app.metacom, blob,
          { name: 'clip.mp4', kind: 'video', mime: 'video/mp4' });`,
        180000,
      );
      assert.equal(added.length, LENGTH);
      try {
        await admin.wait(
          `const state = await ${FILES}.state();
          const p = await app.api.personal.state();
          return state.pending === 0 && state.active.length === 0 &&
            p.outbox.committed === 0 && p.outbox.queued === 0;`,
          180000,
        );
      } catch (error) {
        const seen = await admin.run(`return {
          files: await ${FILES}.state(),
          personal: await app.api.personal.state() };`);
        error.message += ` ${JSON.stringify(seen)}`;
        throw error;
      }
      const local = await admin.run(`return (await ${FILES}.list()).items;`);
      assert.equal(
        local.find(({ fileId }) => fileId === added.fileId).status,
        'complete',
      );
    });
    if (!added) return;

    await t.test('the server holds ciphertext and no plaintext', async () => {
      await checkServer(server.xxiiData);
    });

    let published = false;
    await t.test(
      'a native recording is included in ciphertext backup',
      async () => {
        const native = await resultOf(
          admin,
          `${PAGE_GENERATE}
        const { RecordingWriter } = await import('/recorder.js');
        const writer = new RecordingWriter();
        const recording = 'rec-sync';
        const duration = 60000;
        await writer.open(recording, {
          title: 'Standup recording', chatName: 'general', imported: true,
          started: Date.now() - duration, mime: 'video/webm', extension: 'webm',
        });
        await writer.write(recording, generate(11, ${RECORDING}), duration);
        return writer.close(recording, duration);`,
          120000,
        );
        assert.equal(native.state, 'done');
        assert.equal(native.size, RECORDING);
        await admin.run(`app.openSettings('devices'); return true;`);
        const toggle = 'xxii-settings-devices [data-act="storage-recordings"]';
        await admin.wait(
          `return Boolean(document.querySelector('${toggle}'));`,
        );
        await admin.run(clickAt(toggle));
        await admin.wait(
          `const { items } = await ${FILES}.list({ kind: 'recording' });
          return items.some((item) => item.name === 'Standup recording' &&
            item.status === 'complete' && item.length === ${RECORDING});`,
          120000,
        );
        await admin.wait(
          `const state = await ${FILES}.state();
        const p = await app.api.personal.state();
        return state.pending === 0 && state.active.length === 0 &&
          p.outbox.committed === 0 && p.outbox.queued === 0;`,
          120000,
        );
        published = true;
      },
    );
    await disconnect(browser, admin.tab);

    await t.test(
      'another device reads a range with the creator closed',
      async () => {
        const wanted = itemOf(added.fileId);
        try {
          await joiner.wait(`return Boolean(${wanted});`, 60000);
        } catch (error) {
          const probe = (name, call) =>
            joiner
              .run(`return ${call};`)
              .then((value) => ({ [name]: value }))
              .catch((e) => ({ [name]: `failed ${e.message}` }));
          const seen = await Promise.all([
            probe('files', `${FILES}.state()`),
            probe('refs', `app.api.personal.query({ entity: 'file' })`),
            probe('personal', `app.api.personal.state()`),
          ]);
          error.message += ` ${JSON.stringify(seen)}`;
          throw error;
        }
        const item = await joiner.run(`return ${wanted};`);
        assert.equal(item.name, 'clip.mp4');
        assert.equal(item.status, 'remote');
        assert.equal(item.present, 0);
        const link = await joiner.run(
          `return ${FILES}.url({ fileId: ${JSON.stringify(item.fileId)} });`,
        );
        const start = 7 * 1024 * 1024 + 123;
        const end = start + 4095;
        const part = await joiner.run(rangeOf(link.url, start, end));
        assert.equal(part.status, 206);
        assert.equal(part.range, `bytes ${start}-${end}/${LENGTH}`);
        const expected = Buffer.from(bytes.subarray(start, end + 1));
        assert.deepEqual(Buffer.from(part.base64, 'base64'), expected);
        const after = await joiner.run(`return ${wanted};`);
        assert.equal(after.status, 'remote');
        assert.equal(after.present, 0);
        const retained = await resultOf(
          joiner,
          `return ${FILES}.fetch({ fileId: ${JSON.stringify(item.fileId)} });`,
          240000,
        );
        assert.equal(retained.state, 'complete', JSON.stringify(retained));
        const done = await joiner.run(`return ${wanted};`);
        assert.equal(done.status, 'complete');
        assert.equal(done.present, done.chunks);
        const downloaded = await resultOf(
          joiner,
          `
          const reply = await fetch(${JSON.stringify(link.url)});
          const data = await reply.arrayBuffer();
          const digest = await crypto.subtle.digest('SHA-256', data);
          const hash = Array.from(new Uint8Array(digest),
            (byte) => byte.toString(16).padStart(2, '0')).join('');
          return { status: reply.status, size: data.byteLength, hash };
        `,
          240000,
        );
        assert.deepEqual(downloaded, {
          status: 200,
          size: LENGTH,
          hash: sha(bytes),
        });
      },
    );

    if (!published) return;
    await t.test(
      'the linked library opens a completed recording on demand',
      async () => {
        await joiner.wait(
          `const reply = await ${FILES}.recordings();
        return reply.items.some((item) => item.name === 'Standup recording');`,
          180000,
        );
        await joiner.run(clickAt('#recordings-btn'));
        const row = `.recordings-list .recording-item[data-id^="remote-"]`;
        await joiner.wait(
          `return Boolean(document.querySelector(${JSON.stringify(row)}));`,
          60000,
        );
        const title = await joiner.run(
          `return document.querySelector(${JSON.stringify(row)})
          .textContent;`,
        );
        assert.match(title, /Standup recording/);
        const mark = await joiner.run(
          `return document.querySelector(${JSON.stringify(row)} +
          ' .recording-source').title;`,
        );
        assert.match(mark, /On another device/);
        await joiner.run(
          `document.querySelector(${JSON.stringify(row)} +
          ' .recording-poster-play').click(); return true;`,
        );
        await joiner.wait(
          `const player = document.querySelector('.recordings-player');
        return player.src.includes('/protected-files/');`,
          30000,
        );
        const src = await joiner.run(
          `return document.querySelector('.recordings-player').src;`,
        );
        const expected = generate(11, RECORDING);
        const part = await joiner.run(rangeOf(src, 100, 4195));
        assert.equal(part.status, 206);
        assert.equal(part.range, `bytes 100-4195/${RECORDING}`);
        const slice = Buffer.from(expected.subarray(100, 4196));
        assert.deepEqual(Buffer.from(part.base64, 'base64'), slice);
      },
    );
  },
);
