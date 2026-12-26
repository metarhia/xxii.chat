'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { productStorage } = require('./fixtures/storage.js');

const library = import('../application/static/globalstorage.js');

const loadFiles = () => import('../application/static/recording-files.js');
const loadWebm = () => import('../application/static/recording-webm.js');

const input = {
  id: 'r-1',
  title: '!general 2026-11-19 14:05',
  chat: 'general',
  chatName: '!general',
  call: 'call-1',
  started: 1763300000000,
  mime: 'video/mp4;codecs=avc1.640028,opus',
  extension: 'mp4',
  options: { quality: '720p30' },
  people: ['alex'],
};

test('recording repair keeps the last acknowledged duration', async (t) => {
  const { createRecordingStore } =
    await import('../application/static/recording-store.js');
  const recording = input.id;
  const first = Uint8Array.of(1, 2, 3);
  const tail = Uint8Array.of(4, 5, 6);
  const userId = '11'.repeat(32);
  const deviceId = '22'.repeat(32);
  const account = () => ({ userId, deviceId });
  const proxy = { register() {}, port: () => true };
  for (const confirmed of [true, false]) {
    const name = confirmed ? 'acknowledged tail' : 'unconfirmed tail';
    await t.test(name, async (t) => {
      const { createMemoryFiles } = await library;
      const files = createMemoryFiles();
      const write = files.binary.write;
      let interrupted = false;
      files.binary.write = async (...args) => {
        await write(...args);
        if (interrupted && !confirmed) throw new Error('Interrupted append');
      };
      const native = await productStorage({ files });
      t.after(() => native.close());
      const storage = {
        binary: native.binary,
        readRecord: native.readRecord.bind(native),
        query: native.query.bind(native),
        set(id, data, options) {
          if (interrupted && confirmed && data.writing === null) {
            throw new Error('Interrupted progress update');
          }
          return native.set(id, data, options);
        },
      };
      const { api, source } = createRecordingStore({
        storage,
        account,
        proxy,
        report: assert.fail,
      });
      const client = new EventEmitter();
      const context = { client, peerId: 'recorder' };
      const append = (bytes, duration) =>
        api.write(
          { recording, duration, id: 'bytes' },
          {
            ...context,
            getStream: () => ({
              size: bytes.length,
              terminate() {},
              async *[Symbol.asyncIterator]() {
                yield bytes;
              },
            }),
          },
        );
      await api.open({ recording, meta: input }, context);
      assert.equal((await append(first, 1000)).size, first.length);
      interrupted = true;
      await assert.rejects(append(tail, 3000), /Interrupted /);
      interrupted = false;
      client.emit('close');
      assert.deepEqual(await api.repair(), { repaired: 1, failed: 0 });
      const view = await api.meta({ recording });
      assert.equal(view.state, 'interrupted');
      assert.equal(view.duration, confirmed ? 3000 : 1000);
      const bytes = confirmed ? Uint8Array.of(...first, ...tail) : first;
      assert.equal(view.size, bytes.length);
      const saved = await source(recording, 'program.mp4');
      const response = await saved.serve(new Request('http://localhost'));
      assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes);
    });
  }
});

test('staged tab writes fold into the next stage', async (t) => {
  const { createRecordingStore } =
    await import('../application/static/recording-store.js');
  const recording = input.id;
  const first = Uint8Array.of(1, 2, 3);
  const tail = Uint8Array.of(4, 5, 6);
  const userId = '11'.repeat(32);
  const deviceId = '22'.repeat(32);
  const account = () => ({ userId, deviceId });
  const proxy = { register() {}, port: () => true };
  for (const written of [true, false]) {
    const name = written ? 'written tail' : 'missing tail';
    await t.test(name, async (t) => {
      const { BinaryStore, createMemoryFiles } = await library;
      const files = createMemoryFiles();
      const storage = await productStorage({ files });
      t.after(() => storage.close());
      const tab = new BinaryStore(files);
      t.after(() => tab.close());
      const { api, source } = createRecordingStore({
        storage,
        account,
        proxy,
        report: assert.fail,
      });
      const client = new EventEmitter();
      const context = { client, peerId: 'recorder' };
      const { draft } = await api.open({ recording, meta: input }, context);
      const place = async (offset, bytes) => {
        const file = await tab.open({ ...draft, existing: true });
        try {
          await file.write(bytes, offset);
        } finally {
          await file.close();
        }
      };
      const stage = (bytes, duration, slot) =>
        api.stage({ recording, size: bytes.length, duration, slot }, context);
      await assert.rejects(
        stage(first, 1000, { offset: 4, scale: 1000000 }),
        /duration slot/,
      );
      assert.deepEqual(await stage(first, 1000), { offset: 0 });
      await place(0, first);
      assert.deepEqual(await stage(tail, 3000), { offset: first.length });
      const [item] = (await api.list()).items;
      assert.equal(item.size, first.length);
      assert.equal(item.duration, 1000);
      if (written) await place(first.length, tail);
      client.emit('close');
      assert.deepEqual(await api.repair(), { repaired: 1, failed: 0 });
      const view = await api.meta({ recording });
      const bytes = written ? Uint8Array.of(...first, ...tail) : first;
      assert.equal(view.state, 'interrupted');
      assert.equal(view.duration, written ? 3000 : 1000);
      assert.equal(view.size, bytes.length);
      const reference = await api.reference({ recording });
      assert.equal(reference.size, bytes.length);
      const reader = await tab.openSealed(reference);
      assert.deepEqual(await reader.read(0, bytes.length), bytes);
      await reader.close();
      const saved = await source(recording, 'program.mp4');
      const response = await saved.serve(new Request('http://localhost'));
      assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes);
    });
  }
});

test('a refusal of the recording store keeps its code', async (t) => {
  const { MetacomRouter } = require('metacom/lib/router.js');
  const { createRecordingStore } =
    await import('../application/static/recording-store.js');
  const { recordingHost } =
    await import('../application/static/owner-lifecycle.js');
  const { shownError } = await import('../application/static/coded-error.js');
  const locale = await import('../application/static/locale.js');
  const router = new MetacomRouter({});
  t.after(() => router.close());
  const { port1, port2 } = new MessageChannel();
  t.after(() => port2.close());
  router.attach(port1, { id: 'tab' });
  const waiting = new Map();
  port2.onmessage = ({ data }) => {
    const packet = JSON.parse(data);
    waiting.get(packet.id)?.(packet);
    waiting.delete(packet.id);
  };
  let sequence = 0;
  const call = (name, args) => {
    const id = String(++sequence);
    const reply = new Promise((resolve) => {
      waiting.set(id, resolve);
    });
    const method = `recordingstore/${name}`;
    port2.postMessage(JSON.stringify({ type: 'call', id, method, args }));
    return reply;
  };
  const storage = await productStorage();
  t.after(() => storage.close());
  const store = createRecordingStore({
    storage,
    account: () => ({ userId: '11'.repeat(32), deviceId: '22'.repeat(32) }),
    proxy: recordingHost(router, []),
    report: assert.fail,
  });
  t.after(() => store.close());
  const recording = input.id;
  const opened = await call('open', { recording, meta: input });
  assert.equal(opened.error, undefined);
  const closed = await call('close', { recording, duration: 0 });
  assert.equal(closed.error.code, 'recording.error.empty');
  const russian = (await import('../application/static/locale-ru.js')).default;
  await locale.loadLanguage('ru');
  t.after(() => locale.setLanguage('en'));
  assert.equal(shownError(closed.error), russian['recording.error.empty']);
  assert.notEqual(shownError(closed.error), closed.error.message);
  const absent = await call('resume', { recording: 'r-absent' });
  assert.equal(absent.error.code, 'recording.error.notOpenTab');
  const broken = await call('open', null);
  assert.equal(broken.error.code, 500);
  await assert.rejects(
    store.api.close({ recording: 'r-absent', duration: 0 }, {}),
    { code: 'recording.error.notOpenTab' },
  );
});

test('recordings page on when a sorted query reports no total', async (t) => {
  const { createRecordingStore } =
    await import('../application/static/recording-store.js');
  const userId = '11'.repeat(32);
  const deviceId = '22'.repeat(32);
  const native = await productStorage();
  t.after(() => native.close());
  const query = async (request, options) => {
    const page = await native.query(request, options);
    return request.sort ? { ...page, total: null } : page;
  };
  const storage = new Proxy(native, {
    get(target, name) {
      if (name === 'query') return query;
      const value = target[name];
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const { api } = createRecordingStore({
    storage,
    account: () => ({ userId, deviceId }),
    proxy: { register() {}, port: () => true },
    report: assert.fail,
  });
  const client = new EventEmitter();
  const context = { client, peerId: 'recorder' };
  const ids = ['r-1', 'r-2', 'r-3'];
  for (const [i, recording] of ids.entries()) {
    const meta = { ...input, id: recording, started: input.started + i };
    await api.open({ recording, meta }, context);
  }
  client.emit('close');
  assert.deepEqual(await api.repair(), { repaired: 3, failed: 0 });
  const seen = [];
  let after = null;
  do {
    const page = await api.list({ after, limit: 1 });
    seen.push(...page.items.map((item) => item.id));
    after = page.next;
  } while (after !== null);
  assert.deepEqual(seen, ids.toReversed());
});

test('erasing a recording deletes it whole or not at all', async (t) => {
  const { createRecordingStore } =
    await import('../application/static/recording-store.js');
  const { BinaryStore, createMemoryFiles } = await library;
  const files = createMemoryFiles();
  const storage = await productStorage({ files });
  t.after(() => storage.close());
  const tab = new BinaryStore(files);
  t.after(() => tab.close());
  const userId = '11'.repeat(32);
  const deviceId = '22'.repeat(32);
  const { api, source, close } = createRecordingStore({
    storage,
    account: () => ({ userId, deviceId }),
    proxy: { register() {}, port: () => true },
    report: assert.fail,
  });
  t.after(close);
  const client = new EventEmitter();
  const context = { client, peerId: 'recorder' };
  const bytes = Uint8Array.of(1, 2, 3, 4);
  const record = async (recording) => {
    await api.open({ recording, meta: { ...input, id: recording } }, context);
    await api.write(
      { recording, duration: 1000, id: 'bytes' },
      {
        ...context,
        getStream: () => ({
          size: bytes.length,
          terminate() {},
          async *[Symbol.asyncIterator]() {
            yield bytes;
          },
        }),
      },
    );
    await api.close({ recording, duration: 1000 }, context);
  };
  const play = async (recording, range) => {
    const saved = await source(recording, 'program.mp4');
    const headers = range ? { Range: range } : {};
    const request = new Request('http://localhost', { headers });
    const response = await saved.serve(request);
    return new Uint8Array(await response.arrayBuffer());
  };
  const records = async () => {
    const page = await storage.query({ entity: 'local-recording' });
    return page.items.length;
  };

  await t.test('a body shared with a playing copy', async () => {
    await record('r-1');
    await record('r-2');
    assert.deepEqual(await play('r-1', 'bytes=0-1'), bytes.subarray(0, 2));
    assert.equal(await api.remove({ recording: 'r-2' }), true);
    assert.equal(await api.meta({ recording: 'r-2' }), null);
    assert.deepEqual(await play('r-1'), bytes);
  });

  await t.test('a draft held open elsewhere', async () => {
    const recording = 'edited-1';
    const meta = { ...input, id: recording };
    const { draft } = await api.open({ recording, meta }, context);
    const before = await records();
    const held = await tab.open({ ...draft, existing: true });
    await assert.rejects(api.discardEdit({ recording }, context), /in use/);
    assert.equal(await records(), before);
    await held.close();
    await api.discardEdit({ recording }, context);
    assert.equal(await records(), before - 1);
    const reopen = tab.open({ ...draft, existing: true });
    await assert.rejects(reopen, { code: 'ENOTFOUND' });
  });
});

test('a closed recording store releases its tabs', async (t) => {
  const { createRecordingStore } =
    await import('../application/static/recording-store.js');
  const storage = await productStorage();
  t.after(() => storage.close());
  const userId = '11'.repeat(32);
  const deviceId = '22'.repeat(32);
  const { api, close } = createRecordingStore({
    storage,
    account: () => ({ userId, deviceId }),
    proxy: { register() {}, port: () => true },
    report: assert.fail,
  });
  const client = new EventEmitter();
  const context = { client, peerId: 'recorder' };
  await api.open({ recording: input.id, meta: input }, context);
  assert.equal(client.listenerCount('close'), 1);
  await close();
  assert.equal(client.listenerCount('close'), 0);
  const stage = { recording: input.id, size: 1, duration: 0 };
  await assert.rejects(api.stage(stage, context), /not open in this tab/);
});

test('names replace unsafe characters and keep the date', async () => {
  const { fileNameOf, stampOf, titleOf, programFileOf } = await loadFiles();
  const started = new Date(2026, 10, 19, 14, 5).getTime();
  assert.equal(stampOf(started), '2026-11-19 14-05');
  assert.equal(stampOf(started, ':'), '2026-11-19 14:05');
  assert.equal(
    fileNameOf('!general', started, 'mp4'),
    'xxii !general 2026-11-19 14-05.mp4',
  );
  assert.equal(
    fileNameOf('a/b:c*d?"e<f>g|h\\i\u0001', started, 'webm'),
    'xxii a_b_c_d__e_f_g_h_i_ 2026-11-19 14-05.webm',
  );
  assert.equal(titleOf('!general', started), '!general 2026-11-19 14:05');
  assert.equal(programFileOf('webm'), 'program.webm');
});

test('short dates name today, yesterday, then the day and year', async () => {
  const { dateText } = await loadFiles();
  const now = new Date(2026, 10, 26, 9, 0).getTime();
  const at = (year, month, day, hour, minute) =>
    new Date(year, month, day, hour, minute).getTime();
  assert.equal(dateText(at(2026, 10, 26, 14, 5), now), 'today 02:05 PM');
  assert.equal(dateText(at(2026, 10, 26, 0, 0), now), 'today 12:00 AM');
  assert.equal(dateText(at(2026, 10, 25, 23, 59), now), 'yesterday 11:59 PM');
  assert.equal(dateText(at(2026, 10, 20, 14, 5), now), 'Nov 20');
  assert.equal(dateText(at(2026, 0, 3, 14, 5), now), 'Jan 3');
  assert.equal(dateText(at(2025, 10, 20, 14, 5), now), 'Nov 20, 2025');
  assert.equal(dateText(at(2025, 11, 31, 23, 59), now), 'Dec 31, 2025');
});

test('content disposition has ASCII and UTF-8 names', async () => {
  const { dispositionOf } = await loadFiles();
  const mark = String.fromCharCode(39).repeat(2);
  assert.equal(
    dispositionOf('xxii a.mp4'),
    `attachment; filename="xxii a.mp4"; filename*=UTF-8${mark}xxii%20a.mp4`,
  );
  const text = dispositionOf('чат "1" (a).mp4');
  assert.ok(text.includes('filename="___ _1_ (a).mp4"'));
  assert.ok(text.includes(`filename*=UTF-8${mark}%D1%87`));
  assert.ok(text.includes('%28a%29.mp4'));
  const slash = dispositionOf('a\\');
  assert.ok(slash.startsWith('attachment; filename="a_"; '));
  assert.ok(slash.endsWith(`filename*=UTF-8${mark}a%5C`));
});

test('types and routes come from the stored names', async () => {
  const { typeOf, extensionOf, routeOf, TYPES } = await loadFiles();
  assert.equal(typeOf('video/mp4;codecs=avc1.64001f,opus'), 'video/mp4');
  assert.equal(typeOf(' Video/WebM ; codecs=vp9'), 'video/webm');
  assert.equal(typeOf(undefined), '');
  assert.equal(extensionOf('program.WEBM'), 'webm');
  assert.equal(extensionOf('noextension'), '');
  assert.equal(TYPES.jpg, 'image/jpeg');
  assert.deepEqual(routeOf('/recordings/abc-1/program.mp4'), {
    id: 'abc-1',
    file: 'program.mp4',
  });
  assert.equal(routeOf('/recordings/abc/../x'), null);
  assert.equal(routeOf('/recordings/abc'), null);
  assert.equal(routeOf('/recordings/a b/program.mp4'), null);
  assert.equal(routeOf('/other/abc/program.mp4'), null);
});

test('byte ranges follow the verified rules', async () => {
  const { rangeOf } = await loadFiles();
  const range = (header, size = 1000) => rangeOf(header, size);
  assert.deepEqual(range(undefined), { status: 200, start: 0, end: 999 });
  assert.deepEqual(range('bytes=0-'), { status: 206, start: 0, end: 999 });
  const partial = (start, end) => ({ status: 206, start, end });
  assert.deepEqual(range('bytes=100-199'), partial(100, 199));
  assert.deepEqual(range('bytes=900-5000'), partial(900, 999));
  assert.deepEqual(range('bytes=-100'), { status: 206, start: 900, end: 999 });
  assert.deepEqual(range('bytes=-5000'), { status: 206, start: 0, end: 999 });
  assert.equal(range('bytes=1000-').status, 416);
  assert.equal(range('bytes=-0').status, 416);
  assert.equal(range('bytes=5-1').status, 416);
  assert.equal(range('bytes=0-1,5-9').status, 200);
  assert.equal(range('items=0-1').status, 200);
  assert.equal(range('bytes=-').status, 200);
  assert.equal(range('bytes=0-', 0).status, 200);
});

test('meta starts recording and follows the state machine', async () => {
  const { createMeta, nextMeta } = await loadFiles();
  const meta = createMeta(input);
  assert.deepEqual(meta, {
    ...input,
    stopped: 0,
    duration: 0,
    size: 0,
    state: 'recording',
    videoDetails: undefined,
  });
  const paused = nextMeta(meta, { type: 'pause' });
  assert.equal(paused.state, 'paused');
  assert.equal(meta.state, 'recording');
  assert.equal(nextMeta(paused, { type: 'pause' }), paused);
  assert.equal(nextMeta(meta, { type: 'resume' }), meta);
  const resumed = nextMeta(paused, { type: 'resume' });
  assert.equal(resumed.state, 'recording');
  const tick = { type: 'progress', size: 10, duration: 2 };
  const progress = nextMeta(resumed, tick);
  assert.equal(progress.size, 10);
  assert.equal(progress.duration, 2);
  assert.equal(progress.state, 'recording');
  const inPause = nextMeta(paused, { type: 'progress', size: 20, duration: 3 });
  assert.equal(inPause.state, 'paused');
  assert.equal(inPause.size, 20);
});

test('closing and interrupting end the recording once', async () => {
  const { createMeta, isOpen, nextMeta } = await loadFiles();
  const meta = createMeta(input);
  const close = { type: 'close', size: 500, duration: 5000, time: 99 };
  const done = nextMeta(meta, close);
  assert.equal(isOpen(meta), true);
  assert.equal(isOpen(done), false);
  assert.equal(done.state, 'done');
  assert.equal(done.stopped, 99);
  assert.equal(done.size, 500);
  assert.equal(done.duration, 5000);
  assert.deepEqual(done.people, ['alex']);
  const named = nextMeta(meta, { ...close, people: ['alex', 'bob'] });
  assert.deepEqual(named.people, ['alex', 'bob']);
  const late = { size: 1, duration: 1 };
  assert.equal(nextMeta(done, { type: 'progress', ...late }), done);
  assert.equal(nextMeta(done, { type: 'interrupt', ...late }), done);
  assert.equal(nextMeta(done, { type: 'close', ...close, size: 7 }), done);
  assert.equal(nextMeta(done, { type: 'pause' }), done);
  assert.equal(nextMeta(done, { type: 'resume' }), done);
  const cut = nextMeta(nextMeta(meta, { type: 'pause' }), {
    type: 'interrupt',
    size: 40,
    duration: 4,
  });
  assert.equal(cut.state, 'interrupted');
  assert.equal(cut.size, 40);
  assert.equal(cut.stopped, 0);
  assert.equal(nextMeta(meta, { type: 'unknown' }), meta);
});

test('leaves legacy external recording metadata intact', async () => {
  const { createMeta, isExternalRecording } = await loadFiles();
  assert.equal(isExternalRecording(createMeta(input)), false);
  assert.equal(isExternalRecording({ external: true }), true);
  assert.equal(isExternalRecording({ folder: 'Videos', segments: [] }), true);
});

test('free space decides between ok, low, and full', async () => {
  const { spaceOf, LOW_BYTES, STOP_BYTES } = await loadFiles();
  const quota = 4 * LOW_BYTES;
  const free = (bytes) => spaceOf({ quota, usage: quota - bytes });
  assert.equal(free(LOW_BYTES), 'ok');
  assert.equal(free(LOW_BYTES - 1), 'low');
  assert.equal(free(STOP_BYTES), 'low');
  assert.equal(free(STOP_BYTES - 1), 'full');
  assert.equal(spaceOf({}), 'ok');
  assert.equal(spaceOf(undefined), 'ok');
});

const idBytes = (id) => {
  const bytes = [];
  for (let value = id; value > 0; value = Math.floor(value / 256)) {
    bytes.unshift(value % 256);
  }
  return bytes;
};

const element = (id, content, size = content.length) => {
  const header = idBytes(id);
  const length = size < 127 ? 1 : 2;
  const sizeBytes =
    length === 1 ? [0x80 | size] : [0x40 | (size >> 8), size & 255];
  return header.concat(sizeBytes, content);
};

const unknown = [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
const asciiOf = (text) => Array.from(text, (char) => char.charCodeAt(0));

const fixture = (info, extra = []) => {
  const header = element(0x1a45dfa3, element(0x4286, [1]));
  const tracks = element(0x1654ae6b, [0xae, 0x83, 0xd7, 0x81, 0x01]);
  const cluster = element(0x1f43b675, element(0xe7, [0]));
  const segment = idBytes(0x18538067).concat(unknown, extra, info);
  return Uint8Array.from(header.concat(segment, tracks, cluster));
};

const chromeInfo = element(
  0x1549a966,
  element(0x2ad7b1, [0x0f, 0x42, 0x40]).concat(
    element(0x4d80, asciiOf('Chrome')),
    element(0x5741, asciiOf('Chrome')),
  ),
);

const read = (bytes, offset) =>
  new DataView(bytes.buffer, bytes.byteOffset).getFloat64(offset);

test('webm gets a duration slot inside Info and keeps the rest', async () => {
  const { durationSlotOf, durationBytesOf } = await loadWebm();
  const head = fixture(chromeInfo);
  const slot = durationSlotOf(head);
  assert.ok(slot);
  assert.equal(slot.scale, 1000000);
  assert.equal(slot.bytes.length, head.length + 11);
  const infoAt = head.indexOf(0x15);
  assert.equal(slot.bytes[infoAt + 4], chromeInfo[4] + 11);
  const durationAt = slot.offset - 3;
  assert.deepEqual(
    Array.from(slot.bytes.subarray(durationAt, durationAt + 3)),
    [0x44, 0x89, 0x88],
  );
  assert.equal(read(slot.bytes, slot.offset), 0);
  const patched = Uint8Array.from(slot.bytes);
  patched.set(durationBytesOf(5230, slot.scale), slot.offset);
  assert.equal(read(patched, slot.offset), 5230);
  const tail = head.subarray(infoAt + chromeInfo.length);
  const moved = slot.bytes.subarray(infoAt + chromeInfo.length + 11);
  assert.deepEqual(Array.from(moved), Array.from(tail));
  const before = head.subarray(0, infoAt);
  assert.deepEqual(
    Array.from(slot.bytes.subarray(0, infoAt)),
    Array.from(before),
  );
  const again = durationSlotOf(slot.bytes);
  assert.equal(again.offset, slot.offset);
  assert.equal(again.bytes, slot.bytes);
});

test('duration follows the timecode scale', async () => {
  const { durationSlotOf, durationBytesOf } = await loadWebm();
  const scaled = element(0x1549a966, element(0x2ad7b1, [0x03, 0xd0, 0x90]));
  const slot = durationSlotOf(fixture(scaled));
  assert.equal(slot.scale, 250000);
  const bytes = durationBytesOf(1000, slot.scale);
  assert.equal(read(bytes, 0), 4000);
  const noScale = element(0x1549a966, element(0x4d80, asciiOf('x')));
  assert.equal(durationSlotOf(fixture(noScale)).scale, 1000000);
});

test('webm with other layouts is left alone', async () => {
  const { durationSlotOf } = await loadWebm();
  const seek = element(0x114d9b74, [0xec, 0x80]);
  assert.equal(durationSlotOf(fixture(chromeInfo, seek)), null);
  assert.equal(durationSlotOf(Uint8Array.of(0, 0, 0, 24, 0x66, 0x74)), null);
  assert.equal(durationSlotOf(new Uint8Array(0)), null);
  const head = fixture(chromeInfo);
  assert.equal(durationSlotOf(head.subarray(0, 40)), null);
  const noInfo = fixture([]);
  assert.equal(durationSlotOf(noInfo), null);
  const duration = element(0x4489, [0x40, 0x14, 0, 0, 0, 0, 0, 0]);
  const withDuration = element(0x1549a966, duration);
  const kept = durationSlotOf(fixture(withDuration));
  assert.equal(read(kept.bytes, kept.offset), 5);
  const short = element(0x1549a966, element(0x4489, [0x40, 0x14, 0, 0]));
  assert.equal(durationSlotOf(fixture(short)), null);
});

test('sizes are written as the shortest vint', async () => {
  const { encodeSize } = await loadWebm();
  assert.deepEqual(Array.from(encodeSize(0)), [0x80]);
  assert.deepEqual(Array.from(encodeSize(36)), [0xa4]);
  assert.deepEqual(Array.from(encodeSize(126)), [0xfe]);
  assert.deepEqual(Array.from(encodeSize(127)), [0x40, 0x7f]);
  assert.deepEqual(Array.from(encodeSize(300)), [0x41, 0x2c]);
  assert.deepEqual(Array.from(encodeSize(16382)), [0x7f, 0xfe]);
  assert.deepEqual(Array.from(encodeSize(16383)), [0x20, 0x3f, 0xff]);
});
