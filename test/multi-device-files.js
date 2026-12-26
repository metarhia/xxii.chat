'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createReadStream } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');

const harness = require('./harness.js');
const { fixture } = require('./recording-edit-fixture.js');
const kit = require('./fixtures/multi-device/pairing-kit.js');
const { fileUrlOf } = require('../application/static/file-playback.js');

const { ORIGIN, launch, startCallServer } = harness;
const { PEERS, READY, PERSONAL_READY, installation, linkByUrl, userOf } = kit;

const MARKER = 'PLAINTEXT-MARKER-of-a-private-clip';
const LENGTH = 50 * 1024 * 1024 + 4321;
const RECORDING = 3 * 1024 * 1024 + 99;
const FILES = 'app.api.protectedfiles';
const NAME = 'clip.mp4';
const TARGET = 'recordings:clip-50m';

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
  const needles = [Buffer.from(MARKER), Buffer.from(NAME)];
  const overlap = Math.max(...needles.map(({ length }) => length)) - 1;
  let tail = Buffer.alloc(0);
  let size = 0;
  try {
    for await (const chunk of createReadStream(file)) {
      const bytes = Buffer.concat([tail, chunk]);
      for (const needle of needles) {
        assert.equal(bytes.includes(needle), false, file);
      }
      size += chunk.length;
      tail = bytes.subarray(Math.max(0, bytes.length - overlap));
    }
    return size;
  } catch (error) {
    if (error.code === 'ENOENT') return 0;
    throw error;
  }
};

const checkServer = async (directory) => {
  let total = 0;
  for (const file of await filesOf(directory)) total += await scan(file);
  assert.ok(total >= LENGTH, `${total} bytes on the node`);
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
  const joiner = await linkByUrl(admin, b, before.userId);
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

const recordOf = (target) => `(await app.api.personal.query({
  entity: 'recordings', target: ${JSON.stringify(target)},
})).items[0]?.value`;

const recordingsNamed = (name, size) => `const { items } =
  await app.api.personal.query({ entity: 'recordings', limit: 64 });
  return items.some(({ value }) => value?.name === ${JSON.stringify(name)} &&
    value.file?.size === ${size} && value.file.blob && value.operation);`;

const lesson = `
  const { RecordingWriter } = await import('/recorder.js');
  const { sha256Hex } = await import('/hash.js');
  const mime = 'video/mp4';
  const clip = await (${fixture})(mime);
  const writer = new RecordingWriter();
  try {
    await writer.open('lesson', {
      title: 'Lesson', started: Date.now(), mime, extension: 'mp4',
      imported: true, chat: app.chat, chatName: app.chatName(),
    });
    await writer.write('lesson', clip, 4200);
    await writer.close('lesson', 4200);
  } finally {
    writer.stop();
  }
  return sha256Hex(await clip.arrayBuffer());`;

const visit = async (browser, url) => {
  const { sessionId } = await harness.openAt(browser, url);
  try {
    return await browser.evaluate(
      sessionId,
      `(async () => {
        const { sha256Hex } = await import('/hash.js');
        const deadline = AbortSignal.timeout(20000);
        const pause = async () => {
          deadline.throwIfAborted();
          await new Promise((resolve) => setTimeout(resolve, 100));
        };
        while (!document.querySelector('#watch-player')) await pause();
        const video = document.querySelector('#watch-player');
        const retry = document.querySelector('#watch-retry');
        while (!video.readyState && retry.hidden) await pause();
        if (video.hidden || video.error) {
          return document.querySelector('#watch-status').textContent;
        }
        await video.play();
        const { Metacom } = await import('/metacom.js');
        const worker = navigator.serviceWorker.controller;
        const client = Metacom.create(location.origin.replace(/^http/, 'ws'),
          { worker });
        await client.open();
        await client.load('admission');
        while (!client.api.admission) await pause();
        const admission = await client.api.admission.state();
        if (admission.state === 'accepted') throw new Error('Expected a guest');
        const response = await fetch(video.currentSrc);
        return sha256Hex(await response.arrayBuffer());
      })()`,
    );
  } finally {
    await disconnect(browser, sessionId);
  }
};

const offlineUntil = (isBack) => `
let isBack = false;
Object.defineProperty(navigator, 'onLine', {
  configurable: true, get: () => isBack || ${isBack},
});
window.addEventListener('online', (event) => {
  if (event.isTrusted) event.stopImmediatePropagation();
});
globalThis.connect = () => {
  isBack = true;
  window.dispatchEvent(new Event('online'));
};
globalThis.sockets = 0;
globalThis.isRefused = false;
globalThis.viewers = [];
globalThis.WebSocket = class extends globalThis.WebSocket {
  #peer = '';
  constructor(...args) {
    if (globalThis.isRefused) {
      globalThis.onRefused?.();
      throw new Error('refused');
    }
    super(...args);
    globalThis.sockets++;
    this.addEventListener('message', ({ data }) => {
      if (typeof data !== 'string') return;
      const peers = JSON.parse(data).result?.peers;
      if (peers?.includes(this.#peer)) globalThis.viewers = peers;
    });
  }
  send(data) {
    if (typeof data === 'string') {
      this.#peer = JSON.parse(data).args?.peer ?? this.#peer;
    }
    super.send(data);
  }
};`;

const visitOffline = async (browser, url, isBack, steps) => {
  const init = offlineUntil(isBack);
  const { sessionId } = await harness.openAt(browser, url, init);
  try {
    return await browser.evaluate(
      sessionId,
      `(async () => {
        const deadline = AbortSignal.timeout(20000);
        const until = async (ready) => {
          while (!ready()) {
            deadline.throwIfAborted();
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
        };
        await until(() => document.querySelector('#watch-player')?.readyState);
        const status = document.querySelector('#watch-status');
        ${steps}
        await until(() => globalThis.viewers.length);
        return globalThis.viewers.length;
      })()`,
    );
  } finally {
    await disconnect(browser, sessionId);
  }
};

const JOIN_LATER = `
  if (globalThis.sockets) throw new Error('Connected offline');
  globalThis.isRefused = true;
  globalThis.connect();
  const isFailed = () => status.textContent.includes('Could not');
  await until(isFailed);
  globalThis.isRefused = false;
  globalThis.connect();
  await until(() => !isFailed());`;

const JOIN_AGAIN = `
  globalThis.isRefused = true;
  globalThis.onRefused = () => {
    globalThis.isRefused = false;
    globalThis.connect();
  };
  globalThis.connect();`;

const PLAYER_READY = `document.querySelector('#watch-player[src]') !== null`;

const shareMenu = async (side, id) => {
  await side.run(clickAt('#recordings-btn'));
  const more = `.recording-item[data-id="${id}"] .recording-more`;
  await side.wait(`return Boolean(document.querySelector('${more}'));`);
  await side.run(clickAt(more));
  const items = `document.querySelectorAll('.recording-menu .menu-item')`;
  const found = await side.run(`
    const actions = [...${items}];
    const share = actions.find((item) => item.textContent === 'Share video');
    share?.click();
    return Boolean(share);`);
  assert.ok(found, 'Share video in the recording menu');
};

test(
  'a recording shared by link on two devices',
  { timeout: 180000 },
  async (t) => {
    await startCallServer(t, { XXII_NODE_ACCESS: 'public' });
    const browser = await launch(t, harness.MEDIA_FLAGS);
    const a = await installation(t, browser, PEERS[0]);
    const admin = await a.openMember();
    await admin.wait(PERSONAL_READY);
    await t.test('a missing recording is not an upload', async () => {
      const message = await admin.run(`
        const { linkMessage } = await import('/file-links.js');
        return ${FILES}.share({ recording: 'missing' }).catch(linkMessage);`);
      assert.equal(message, 'This video is unavailable.');
    });
    const digest = await admin.run(lesson);
    const list = `${FILES}.sharedLinks({ recording: 'lesson' })`;
    const status = `document.querySelector('dialog[open] [role=status]')`;
    const make = 'dialog[open] .collection-toolbar button';
    const input = `document.querySelector('dialog[open] .share-url input')`;
    await shareMenu(admin, 'lesson');
    await admin.wait(`return ${status}?.textContent === 'No links yet.';`);
    await admin.run(clickAt(make));
    await admin.wait(`return ${status}.textContent.includes('Uploading');`);
    assert.deepEqual(await admin.run(`return ${list};`), []);
    await t.test('one request waits for the upload and the link', async () => {
      await admin.wait(`return ${status}.textContent === 'Link made.';`);
    });
    await admin.wait(`return (await ${list}).length === 1;`);
    const [made] = await admin.run(`return ${list};`);
    const { hash, url } = made;
    const address = ORIGIN + url;
    const show = `return ${FILES}.sharedLink({ hash: '${hash}' });`;
    await t.test('the dialog gives a complete working address', async () => {
      assert.equal(await admin.run(`return ${input}.value;`), address);
      const copied = await admin.run(`
        let result;
        navigator.clipboard.writeText = async (text) => { result = text; };
        document.querySelector('dialog[open] .share-url button').click();
        return result;`);
      assert.equal(copied, address);
      assert.equal(await visit(browser, address), digest);
    });
    await t.test('a page opened offline joins the viewers later', async () => {
      const seen = await visitOffline(browser, address, false, JOIN_LATER);
      assert.equal(seen, 1);
    });
    await t.test(
      'a return of the network in a failed join counts',
      async () => {
        assert.equal(
          await visitOffline(browser, address, false, JOIN_AGAIN),
          1,
        );
      },
    );
    await t.test('a page that is online by then joins at once', async () => {
      assert.equal(await visitOffline(browser, address, PLAYER_READY, ''), 1);
    });
    assert.deepEqual(await admin.run(show), { hash, url, linked: true });
    assert.deepEqual(await admin.run(show), { hash, url, linked: true });
    await admin.run(`document.querySelector('dialog[open]').close();`);
    const b = await installation(t, browser, PEERS[1]);
    const { userId } = await userOf(admin);
    const joiner = await linkByUrl(admin, b, userId);
    await joiner.wait(PERSONAL_READY);
    await joiner.wait(`return (await ${list}).length === 1;`);
    assert.deepEqual(await joiner.run(`return ${list};`), [made]);
    assert.deepEqual(await joiner.run(show), { hash, url, linked: true });
    await disconnect(browser, admin.tab);
    await t.test('a visitor opens the link without an account', async () => {
      assert.equal(await visit(browser, address), digest);
    });
    await t.test(
      'the other device has the same link in Recordings',
      async () => {
        await shareMenu(joiner, 'remote-lesson');
        await joiner.wait(`return Boolean(${input});`);
        assert.equal(await joiner.run(`return ${input}.value;`), address);
      },
    );
    await joiner.run(clickAt('dialog[open] .collection-row > button'));
    await joiner.wait(`return ${status}.textContent.includes('no longer');`);
    assert.equal(await joiner.run(`return ${input};`), null);
    assert.deepEqual(await joiner.run(`return ${list};`), []);
    assert.equal(await joiner.run(show), null);
    await t.test('a new visitor cannot use the withdrawn link', async () => {
      assert.equal(await visit(browser, address), 'This video is unavailable.');
    });
    await joiner.run(clickAt(make));
    await joiner.wait(`return ${status}.textContent === 'Link made.';`);
    const [again] = await joiner.run(`return ${list};`);
    assert.notEqual(again.hash, hash);
    assert.notEqual(again.url, url);
    assert.equal(await joiner.run(show), null);
    await disconnect(browser, joiner.tab);
    assert.equal(await visit(browser, ORIGIN + again.url), digest);
    assert.equal(await visit(browser, address), 'This video is unavailable.');
  },
);

test(
  'protected files move between devices without the creator online',
  { timeout: 900000 },
  async (t) => {
    const server = await startCallServer(t);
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
      const chat = await resultOf(
        admin,
        `${PAGE_GENERATE}
        const { holdFile } = await import('/file-client.js');
        const bytes = generate(7, ${LENGTH});
        const blob = new Blob([bytes], { type: 'video/mp4' });
        const chat = 'personal:' + app.userId;
        const meta = { chat, name: ${JSON.stringify(NAME)}, mime: 'video/mp4' };
        const file = await holdFile(app.metacom, blob, meta);
        await app.api.personal.mutate({
          entity: 'recordings', target: ${JSON.stringify(TARGET)},
          fields: { name: ${JSON.stringify(NAME)}, kind: 'video', file,
            duration: 1000, at: Date.now() },
        });
        return chat;`,
        180000,
      );
      const record = recordOf(TARGET);
      await admin.wait(`return Boolean(${record}?.file?.blob);`, 180000);
      const { file, operation } = await admin.run(`return ${record};`);
      added = { chat, file, operation };
      assert.equal(added.file.size, LENGTH);
      assert.match(added.file.blob, /^[0-9a-f]{64}$/);
      assert.match(operation, /^[A-Za-z0-9_-]{22}$/);
      assert.equal('local' in added.file, false);
      await admin.wait(
        `const state = await ${FILES}.state();
        return !state.sending.length && !state.active.length &&
          state.bytes >= ${LENGTH};`,
        180000,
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
          recordingsNamed('Standup recording', RECORDING),
          120000,
        );
        await admin.wait(
          `const state = await ${FILES}.state();
          return !state.sending.length && !state.active.length;`,
          120000,
        );
        published = true;
      },
    );
    await disconnect(browser, admin.tab);

    await t.test(
      'another device reads a range with the creator closed',
      async () => {
        const wanted = `return ${recordOf(TARGET)};`;
        try {
          await joiner.wait(`return Boolean(${recordOf(TARGET)}?.file);`);
        } catch (error) {
          const probe = (name, call) =>
            joiner
              .run(`return ${call};`)
              .then((value) => ({ [name]: value }))
              .catch((e) => ({ [name]: `failed ${e.message}` }));
          const seen = await Promise.all([
            probe('files', `${FILES}.state()`),
            probe('personal', `app.api.personal.state()`),
          ]);
          error.message += ` ${JSON.stringify(seen)}`;
          throw error;
        }
        const { file, operation } = await joiner.run(wanted);
        assert.deepEqual(file, added.file);
        assert.equal(operation, added.operation);
        const before = await joiner.run(`return ${FILES}.state();`);
        assert.equal(before.bytes, 0);
        const { chat } = added;
        const { blob, name, mime, size } = file;
        const url = fileUrlOf(blob, name, chat, mime, size, operation);
        const start = 7 * 1024 * 1024 + 123;
        const end = start + 4095;
        const part = await joiner.run(rangeOf(url, start, end));
        assert.equal(part.status, 206);
        assert.equal(part.range, `bytes ${start}-${end}/${LENGTH}`);
        const expected = Buffer.from(bytes.subarray(start, end + 1));
        assert.deepEqual(Buffer.from(part.base64, 'base64'), expected);
        const route = JSON.stringify({ chat, blob, size, operation });
        const retained = await resultOf(
          joiner,
          `return ${FILES}.fetch(${route});`,
          240000,
        );
        assert.equal(retained.state, 'complete', JSON.stringify(retained));
        const after = await joiner.run(`return ${FILES}.state();`);
        assert.ok(after.bytes >= LENGTH, JSON.stringify(after));
        const downloaded = await resultOf(
          joiner,
          `
          const reply = await fetch(${JSON.stringify(url)});
          const data = await reply.arrayBuffer();
          const digest = await crypto.subtle.digest('SHA-256', data);
          const hash = Array.from(new Uint8Array(digest),
            (byte) => byte.toString(16).padStart(2, '0')).join('');
          return { status: reply.status, size: data.byteLength, hash,
            type: reply.headers.get('Content-Type') };
        `,
          240000,
        );
        assert.deepEqual(downloaded, {
          status: 200,
          size: LENGTH,
          hash: sha(bytes),
          type: 'video/mp4',
        });
      },
    );

    if (!published) return;
    await t.test(
      'the linked library opens a completed recording on demand',
      async () => {
        await joiner.wait(
          recordingsNamed('Standup recording', RECORDING),
          180000,
        );
        await joiner.run(clickAt('#recordings-btn'));
        const row = '.recordings-list [data-id="remote-rec-sync"]';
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
        assert.match(mark, /From another device/);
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
