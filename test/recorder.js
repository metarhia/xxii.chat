'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { flush } = require('./fakes.js');

const load = () => import('../application/static/recorder.js');
const loadLayout = () => import('../application/static/layout.js');
const loadClient = () => import('../application/static/recording-client.js');

const createRecording = (supported) => {
  const created = [];
  class FakeRecording {
    constructor(stream, options) {
      this.stream = stream;
      this.options = options;
      this.state = 'inactive';
      this.listeners = new Map();
      this.slice = 0;
      created.push(this);
    }

    static isTypeSupported(mime) {
      return supported.includes(mime);
    }

    addEventListener(name, listener) {
      const list = this.listeners.get(name) ?? [];
      list.push(listener);
      this.listeners.set(name, list);
    }

    removeEventListener(name, listener) {
      const list = this.listeners.get(name) ?? [];
      this.listeners.set(
        name,
        list.filter((item) => item !== listener),
      );
    }

    emit(name, event) {
      const list = this.listeners.get(name) ?? [];
      for (const listener of list.slice()) listener(event);
    }

    start(slice) {
      this.slice = slice;
      this.state = 'recording';
    }

    pause() {
      this.state = 'paused';
    }

    resume() {
      this.state = 'recording';
    }

    stop() {
      this.state = 'inactive';
      setImmediate(() => this.emit('stop', {}));
    }
  }
  return { FakeRecording, created };
};

const slowBlob = (text, ms) => {
  const blob = new Blob([text]);
  const arrayBuffer = blob.arrayBuffer.bind(blob);
  blob.arrayBuffer = async () => {
    await delay(ms);
    return arrayBuffer();
  };
  return blob;
};

const textOf = async (blob) => {
  assert.ok(blob instanceof Blob);
  const bytes = await blob.arrayBuffer();
  return new TextDecoder().decode(bytes);
};

const createWriter = (extra = {}) => {
  const calls = [];
  const writer = {
    calls,
    async open(recording, meta) {
      calls.push(['open', recording, meta.mime, meta.extension]);
      return { meta };
    },
    async write(recording, chunk, duration) {
      const text = await textOf(chunk);
      calls.push(['write', text, duration]);
      if (extra.failOn === text) throw new Error('disk full');
      return calls.filter((call) => call[0] === 'write').length * 10;
    },
    async pause(recording) {
      calls.push(['pause', recording]);
    },
    async resume(recording) {
      calls.push(['resume', recording]);
    },
    async poster(recording, bytes) {
      calls.push(['poster', recording, bytes.byteLength]);
    },
    async close(recording, duration, people) {
      calls.push(['close', recording, duration, people]);
      return { id: recording, state: 'done', duration, size: 99 };
    },
    async abort(recording, duration) {
      calls.push(['abort', recording, duration]);
      return { id: recording, state: 'interrupted', duration };
    },
  };
  return writer;
};

const WEBM = 'video/webm;codecs=vp9,opus';

const posterBlob = { arrayBuffer: async () => new ArrayBuffer(8) };

const createSetup = async (supported, extra = {}) => {
  const { Recorder } = await load();
  const { QUALITIES } = await loadLayout();
  const { FakeRecording, created } = createRecording(supported);
  const writer = createWriter(extra);
  const time = { now: 1000 };
  const canvas = {
    toBlob: (callback) => callback(posterBlob),
  };
  const recorder = new Recorder({
    compositor: { track: 'video-track', canvas },
    mixer: { track: 'audio-track' },
    writer,
    quality: QUALITIES['1080p30'],
    Recording: FakeRecording,
    streamOf: (tracks) => ({ tracks }),
    now: () => time.now,
  });
  return { recorder, writer, time, created };
};

const info = {
  id: 'r-1',
  title: 'title',
  chat: 'chat:open:RoomOneRoomOneRoomOneA',
  chatName: '!Room',
  call: 'call-1',
  started: 1000,
  options: {},
  people: ['alex'],
};

test('the first supported format wins in list order', async () => {
  const { FORMATS, formatOf } = await load();
  const all = FORMATS.map((format) => format.mime);
  assert.equal(formatOf((mime) => all.includes(mime)).mime, all[0]);
  const withoutAac = all.slice(1);
  const opus = formatOf((mime) => withoutAac.includes(mime));
  assert.equal(opus.mime, 'video/mp4;codecs=avc1.640028,opus');
  assert.equal(opus.extension, 'mp4');
  const webm = formatOf((mime) => mime.startsWith('video/webm'));
  assert.equal(webm.mime, 'video/webm;codecs=vp9,opus');
  assert.equal(webm.extension, 'webm');
  const vp8 = formatOf((mime) => mime.includes('vp8'));
  assert.equal(vp8.mime, 'video/webm;codecs=vp8,opus');
  assert.equal(
    formatOf(() => false),
    null,
  );
  const custom = [{ mime: 'video/webm', extension: 'webm' }];
  assert.equal(formatOf(() => true, custom).mime, 'video/webm');
});

test('formats list MP4 with AAC first, then WebM VP9', async () => {
  const { FORMATS } = await load();
  assert.deepEqual(
    FORMATS.map((format) => format.mime),
    [
      'video/mp4;codecs=avc1.640028,mp4a.40.2',
      'video/mp4;codecs=avc1.640028,opus',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
    ],
  );
});

test('recorder options take the bitrate from the quality', async () => {
  const { optionsOf, FORMATS } = await load();
  const { QUALITIES } = await loadLayout();
  const options = optionsOf(FORMATS[1], QUALITIES['720p30']);
  assert.equal(options.mimeType, FORMATS[1].mime);
  assert.equal(options.videoBitsPerSecond, 3000000);
  assert.equal(options.audioBitsPerSecond, 128000);
  assert.equal(options.videoKeyFrameIntervalDuration, 2000);
  const hd = optionsOf(FORMATS[2], QUALITIES['1080p60']);
  assert.equal(hd.videoBitsPerSecond, 9000000);
});

test('chunks reach the writer in order when they resolve late', async () => {
  const { ChunkQueue } = await load();
  const sent = [];
  const queue = new ChunkQueue(
    async (chunk, duration) => {
      sent.push([await textOf(chunk), duration]);
    },
    () => assert.fail('no error expected'),
  );
  queue.push(slowBlob('a', 30), 1);
  queue.push(slowBlob('b', 1), 2);
  queue.push(slowBlob('c', 10), 3);
  await queue.drain();
  assert.deepEqual(sent, [
    ['a', 1],
    ['b', 2],
    ['c', 3],
  ]);
});

test('a failed chunk stops the queue and reports once', async () => {
  const { ChunkQueue } = await load();
  const sent = [];
  const errors = [];
  const queue = new ChunkQueue(
    async (chunk) => {
      const text = await textOf(chunk);
      if (text === 'b') throw new Error('quota');
      sent.push(text);
    },
    (error) => errors.push(error.message),
  );
  for (const text of ['a', 'b', 'c', 'd']) queue.push(slowBlob(text, 1), 0);
  await queue.drain();
  assert.deepEqual(sent, ['a']);
  assert.deepEqual(errors, ['quota']);
  assert.equal(queue.error.message, 'quota');
});

test('recorder starts, records in order, and stops with a flush', async () => {
  const { recorder, writer, time, created } = await createSetup([
    'video/mp4;codecs=avc1.640028,opus',
    'video/webm;codecs=vp9,opus',
  ]);
  const states = [];
  const progress = [];
  recorder.on('state', (state) => states.push(state));
  recorder.on('progress', (value) => progress.push(value.size));
  const meta = await recorder.start(info);
  assert.equal(meta.mime, 'video/mp4;codecs=avc1.640028,opus');
  assert.equal(meta.extension, 'mp4');
  assert.equal(meta.state, 'recording');
  assert.equal(recorder.format.extension, 'mp4');
  const source = created[0];
  assert.equal(source.slice, 1000);
  assert.deepEqual(source.stream.tracks, ['video-track', 'audio-track']);
  assert.equal(source.options.videoBitsPerSecond, 6000000);
  time.now = 2000;
  source.emit('dataavailable', { data: slowBlob('one', 20) });
  time.now = 3000;
  source.emit('dataavailable', { data: slowBlob('two', 1) });
  source.emit('dataavailable', { data: slowBlob('', 0) });
  assert.equal(recorder.activeMs, 2000);
  time.now = 3500;
  const stopped = recorder.stop({ people: ['alex', 'bob'] });
  const again = recorder.stop();
  const result = await stopped;
  assert.equal(await again, result);
  assert.equal(result.state, 'done');
  assert.equal(recorder.state, 'stopped');
  const kinds = writer.calls.map((call) => call[0]);
  assert.deepEqual(kinds, ['open', 'write', 'write', 'poster', 'close']);
  assert.deepEqual(writer.calls[1], ['write', 'one', 1000]);
  assert.deepEqual(writer.calls[2], ['write', 'two', 2000]);
  assert.deepEqual(writer.calls[4], ['close', 'r-1', 2500, ['alex', 'bob']]);
  assert.deepEqual(progress, [10, 20]);
  assert.deepEqual(states, ['recording', 'stopped']);
  assert.equal(recorder.size, 20);
  assert.equal(source.listeners.get('dataavailable').length, 0);
});

test('pause stops the clock and resume continues it', async () => {
  const { recorder, writer, time, created } = await createSetup([
    'video/webm;codecs=vp9,opus',
  ]);
  const meta = await recorder.start({ ...info, id: 'r-2' });
  assert.equal(meta.extension, 'webm');
  time.now = 3000;
  recorder.pause();
  assert.equal(recorder.state, 'paused');
  await flush();
  assert.equal(created[0].state, 'paused');
  time.now = 9000;
  assert.equal(recorder.activeMs, 2000);
  recorder.pause();
  recorder.resume();
  assert.equal(recorder.state, 'recording');
  await flush();
  assert.equal(created[0].state, 'recording');
  time.now = 10000;
  assert.equal(recorder.activeMs, 3000);
  recorder.resume();
  await recorder.stop();
  await flush();
  const close = writer.calls.find((call) => call[0] === 'close');
  assert.equal(close[2], 3000);
  const kinds = writer.calls.map((call) => call[0]);
  assert.deepEqual(kinds.slice(0, 3), ['open', 'pause', 'resume']);
});

test('a paused recording can stop and counts only recorded time', async () => {
  const { recorder, writer, time } = await createSetup([
    'video/webm;codecs=vp8,opus',
  ]);
  await recorder.start({ ...info, id: 'r-3' });
  time.now = 2500;
  recorder.pause();
  await flush();
  time.now = 8000;
  await recorder.stop();
  const close = writer.calls.find((call) => call[0] === 'close');
  assert.equal(close[2], 1500);
});

test('a writer failure aborts the recording and reports it', async () => {
  const { recorder, writer, created } = await createSetup(
    ['video/webm;codecs=vp9,opus'],
    { failOn: 'bad' },
  );
  const failures = [];
  recorder.on('failure', (error) => failures.push(error.message));
  await recorder.start({ ...info, id: 'r-4' });
  created[0].emit('dataavailable', { data: slowBlob('ok', 1) });
  created[0].emit('dataavailable', { data: slowBlob('bad', 1) });
  created[0].emit('dataavailable', { data: slowBlob('late', 1) });
  for (let attempt = 0; attempt < 50; attempt++) {
    if (recorder.state === 'stopped') break;
    await delay(10);
  }
  assert.equal(recorder.state, 'stopped');
  assert.deepEqual(failures, ['disk full']);
  const kinds = writer.calls.map((call) => call[0]);
  assert.equal(kinds.includes('abort'), true);
  assert.equal(kinds.includes('close'), false);
  const writes = writer.calls.filter((call) => call[0] === 'write');
  assert.deepEqual(
    writes.map((call) => call[1]),
    ['ok', 'bad'],
  );
  assert.equal(recorder.meta.state, 'interrupted');
});

test('a long freeze ends the recording where it began', async () => {
  const { recorder, writer, time, created } = await createSetup([WEBM]);
  const failures = [];
  recorder.on('failure', ({ code }) => failures.push(code));
  await recorder.start({ ...info, id: 'r-5' });
  const [source] = created;
  time.now = 2000;
  source.emit('dataavailable', { data: slowBlob('before', 1) });
  time.now = 2000 + 299000;
  source.emit('dataavailable', { data: slowBlob('kept', 1) });
  assert.deepEqual(failures, []);
  time.now += 300000;
  source.emit('dataavailable', { data: slowBlob('after', 1) });
  source.emit('dataavailable', { data: slowBlob('later', 1) });
  const meta = await recorder.stop();
  assert.deepEqual(failures, ['recording.error.stoodStill']);
  assert.equal(meta.state, 'done');
  assert.equal(meta.duration, 300000);
  const writes = writer.calls.filter(([name]) => name === 'write');
  assert.deepEqual(
    writes.map(([, text]) => text),
    ['before', 'kept'],
  );
});

test('a freeze during a pause does not end the recording', async () => {
  const { recorder, time, created } = await createSetup([WEBM]);
  recorder.on('failure', assert.fail);
  await recorder.start({ ...info, id: 'r-6' });
  recorder.pause();
  await flush();
  time.now += 3600000;
  recorder.resume();
  await flush();
  time.now += 1000;
  created[0].emit('dataavailable', { data: slowBlob('after', 1) });
  const meta = await recorder.stop();
  assert.equal(meta.duration, 1000);
});

const installSound = (t, createReadable) => {
  const events = [];
  globalThis.MediaStreamTrackProcessor = class {
    constructor() {
      this.readable = createReadable();
    }
  };
  globalThis.MediaStreamTrackGenerator = class {
    constructor() {
      const write = ({ timestamp }) => void events.push(timestamp / 1000);
      this.writable = new WritableStream({ write });
      this.stop = () => void events.push('end');
    }
  };
  globalThis.AudioData = class {
    constructor(fields) {
      Object.assign(this, fields);
    }
  };
  t.after(() => {
    delete globalThis.MediaStreamTrackProcessor;
    delete globalThis.MediaStreamTrackGenerator;
    delete globalThis.AudioData;
  });
  return events;
};

const slowSound = (t) => {
  installSound(t, () => new ReadableStream({}));
  const gate = Promise.withResolvers();
  const Generator = globalThis.MediaStreamTrackGenerator;
  globalThis.MediaStreamTrackGenerator = class extends Generator {
    constructor() {
      super();
      this.writable = new WritableStream({ write: () => gate.promise });
    }
  };
  return gate;
};

const SLEEPS = [
  { action: 'pause', hasChunk: true },
  { action: 'pause', hasChunk: false },
  { action: 'stop', hasChunk: true },
  { action: 'stop', hasChunk: false },
];

for (const { action, hasChunk } of SLEEPS) {
  const rest = hasChunk ? 'a chunk' : 'nothing';
  test(`an hour asleep as a ${action} ends, then ${rest}`, async (t) => {
    const gate = slowSound(t);
    const { recorder, writer, time, created } = await createSetup([WEBM]);
    const failures = [];
    recorder.on('failure', ({ code }) => failures.push(code));
    await recorder.start({ ...info, id: 'r-7' });
    const [source] = created;
    time.now += 2000;
    source.emit('dataavailable', { data: slowBlob('before', 1) });
    time.now += 500;
    const ended = recorder[action]();
    await flush();
    time.now += 3600000;
    gate.resolve();
    const data = slowBlob('after', 1);
    if (hasChunk) source.emit('dataavailable', { data });
    await ended;
    for (let i = 0; i < 200 && source.state === 'recording'; i++) {
      await delay(10);
    }
    const meta = await recorder.stop();
    assert.equal(meta.state, 'done');
    assert.equal(meta.duration, 2000);
    const isPause = action === 'pause';
    assert.deepEqual(failures, isPause ? ['recording.error.stoodStill'] : []);
    const writes = writer.calls.filter(([name]) => name === 'write');
    assert.deepEqual(
      writes.map(([, text]) => text),
      ['before'],
    );
  });
}

test('an hour asleep in a pause that is over soon ends it all', async (t) => {
  const gate = slowSound(t);
  const { recorder, time, created } = await createSetup([WEBM]);
  const failures = [];
  recorder.on('failure', ({ code }) => failures.push(code));
  await recorder.start({ ...info, id: 'r-7' });
  const [source] = created;
  time.now += 2000;
  source.emit('dataavailable', { data: slowBlob('before', 1) });
  time.now += 500;
  recorder.pause();
  recorder.resume();
  await flush();
  time.now += 3600000;
  gate.resolve();
  for (let i = 0; i < 200 && !failures.length; i++) await delay(10);
  time.now += 7000;
  const meta = await recorder.stop();
  assert.deepEqual(failures, ['recording.error.stoodStill']);
  assert.equal(meta.duration, 2000);
  assert.equal(recorder.activeMs, 2000);
});

test('a failure at the start aborts the recording', async (t) => {
  const { recorder, writer, created } = await createSetup([WEBM]);
  const events = installSound(t, () => {
    throw new Error('no samples');
  });
  await assert.rejects(recorder.start(info), { message: 'no samples' });
  assert.equal(created[0].state, 'inactive');
  assert.equal(recorder.state, 'idle');
  assert.equal(writer.calls.at(-1)[0], 'abort');
  assert.deepEqual(events, ['end']);
});

test('a failure of the sound keeps what is recorded', async (t) => {
  const { recorder, writer, created } = await createSetup([WEBM]);
  let source = null;
  const start = (controller) => void (source = controller);
  installSound(t, () => new ReadableStream({ start }));
  const failure = new Promise((resolve) => {
    recorder.on('failure', resolve);
  });
  await recorder.start(info);
  created[0].emit('dataavailable', { data: slowBlob('kept', 1) });
  source.error(new Error('sound broke'));
  assert.equal((await failure).message, 'sound broke');
  const meta = await recorder.stop();
  assert.equal(meta.state, 'done');
  const kinds = writer.calls.map((call) => call[0]);
  assert.deepEqual(kinds, ['open', 'write', 'poster', 'close']);
});

test('a recorder pauses and stops only after its sound', async (t) => {
  const { recorder, created } = await createSetup([WEBM]);
  const now = { at: 1000 };
  t.mock.method(performance, 'now', () => now.at);
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  let source = null;
  const events = installSound(t, () => {
    const start = (controller) => void (source = controller);
    const cancel = () => void (source = null);
    return new ReadableStream({ start, cancel });
  });
  const pass = async (ms) => {
    for (let spent = 0; spent < ms; spent += 10) {
      source?.enqueue({
        sampleRate: 48000,
        numberOfChannels: 1,
        timestamp: now.at * 1000,
        numberOfFrames: 480,
        copyTo: () => undefined,
        close: () => undefined,
      });
      now.at += 10;
      t.mock.timers.tick(10);
      await new Promise((resolve) => void setImmediate(resolve));
    }
  };
  await recorder.start(info);
  const [part] = created;
  for (const name of ['pause', 'resume', 'stop']) {
    const act = part[name].bind(part);
    part[name] = () => {
      events.push([name, now.at]);
      act();
    };
  }
  for (const action of ['pause', 'resume', 'stop']) {
    await pass(200);
    events.push([`${action} asked`, now.at]);
    recorder[action]();
  }
  await pass(200);
  await recorder.stop();
  const names = events.map((event) => event[0] ?? event);
  const timeOf = (name) => events[names.indexOf(name)][1];
  for (const name of ['pause', 'stop']) {
    const last = events.slice(0, names.indexOf(name)).findLast(Number);
    const short = timeOf(`${name} asked`) - (last + 10 - 80);
    assert.ok(short >= 0 && short <= 10, `${name}: ${short} ms`);
    assert.ok(timeOf(name) >= last + 10);
  }
  const between = events.slice(names.indexOf('pause'), names.indexOf('resume'));
  assert.equal(between.some(Number), false);
});

test('recorder refuses to start without a supported format', async () => {
  const { recorder, writer } = await createSetup([]);
  await assert.rejects(recorder.start(info), /cannot record/);
  assert.equal(recorder.state, 'idle');
  assert.equal(writer.calls.length, 0);
  assert.equal(await recorder.stop(), null);
});

test('recorder ignores pause before start and a second start', async () => {
  const { recorder, writer, created } = await createSetup([
    'video/webm;codecs=vp9,opus',
  ]);
  recorder.pause();
  recorder.resume();
  assert.equal(recorder.state, 'idle');
  const first = await recorder.start(info);
  const second = await recorder.start(info);
  assert.equal(second, first);
  assert.equal(created.length, 1);
  assert.equal(writer.calls.filter((call) => call[0] === 'open').length, 1);
  await recorder.stop();
});

test('recording writer awaits bounded Blob uploads', async (t) => {
  const { RecordingWriter, TRANSFER_BYTES: block } = await load();
  const { bindRecordingStore } = await loadClient();
  const partSizes = [];
  const received = new Map();
  let size = 0;
  const recordingstore = {
    async write({ id, recording, duration }) {
      assert.equal(recording, 'r-1');
      assert.equal(duration, 735);
      const bytes = await received.get(id);
      received.delete(id);
      size += bytes.byteLength;
      return { size };
    },
  };
  const client = {
    api: { recordingstore },
    createBlobUploader(part) {
      assert.equal(received.size, 0);
      partSizes.push(part.size);
      const id = String(partSizes.length);
      const { promise, resolve } = Promise.withResolvers();
      received.set(id, promise);
      return { id, upload: async () => resolve(await part.arrayBuffer()) };
    },
  };
  bindRecordingStore(client);
  t.after(() => bindRecordingStore(null));
  const writer = new RecordingWriter();
  const blob = new Blob([new Uint8Array(block), Uint8Array.of(3, 6, 9)]);
  assert.equal(await writer.write('r-1', blob, 735), block + 3);
  assert.deepEqual(partSizes, [block, 3]);
  assert.equal(received.size, 0);
});

const OWNER_PROTOCOL = 'globalstorage.owner:2';

const fakeServiceWorker = (name, respond, { hello = () => true } = {}) => {
  const listeners = new EventTarget();
  const owners = [];
  let generation = 0;
  const controller = {
    postMessage(message, [port]) {
      assert.equal(message.protocol, OWNER_PROTOCOL);
      assert.equal(message.name, name);
      const reply = (fields) => {
        port.postMessage({ protocol: OWNER_PROTOCOL, name, ...fields });
        port.close();
      };
      const { id, type } = message;
      if (type === 'hello') {
        if (!hello()) return;
        generation++;
        const owner = `owner-${generation}`;
        owners.push(owner);
        return void reply({ id, owner, generation });
      }
      Promise.resolve(respond(message)).then(
        (value) => reply({ id, value }),
        (error) => {
          const { name: kind, message: text, code } = error;
          reply({ id, error: { name: kind, message: text, code } });
        },
      );
    },
  };
  const container = {
    controller,
    addEventListener: listeners.addEventListener.bind(listeners),
    removeEventListener: listeners.removeEventListener.bind(listeners),
  };
  const descriptor = Object.getOwnPropertyDescriptor(
    navigator,
    'serviceWorker',
  );
  Object.defineProperty(navigator, 'serviceWorker', {
    value: container,
    configurable: true,
  });
  const restore = () => {
    listeners.dispatchEvent(new Event('controllerchange'));
    if (descriptor) {
      Object.defineProperty(navigator, 'serviceWorker', descriptor);
    } else {
      delete navigator.serviceWorker;
    }
  };
  return { owners, restore };
};

test('a staged chunk is retried in place after a transition', async (t) => {
  const { RecordingWriter } = await load();
  const { bindRecordingStore } = await loadClient();
  const { STORAGE_NAME } =
    await import('../application/static/storage-usage.js');
  const draft = { namespace: 'a'.repeat(64), id: crypto.randomUUID() };
  const staged = [];
  const calls = [];
  const recordingstore = {
    open: async () => ({ meta: {}, draft }),
    stage: async (args) => {
      staged.push(args);
      return { offset: 7 * staged.length };
    },
    close: async () => {
      calls.push('close');
      throw new Error('The recording is not open in this tab');
    },
    repair: async () => {
      calls.push('repair');
      return { repaired: 1, failed: 0 };
    },
  };
  bindRecordingStore({ api: { recordingstore } });
  t.after(() => bindRecordingStore(null));
  const writes = [];
  const sw = fakeServiceWorker(STORAGE_NAME, async (message) => {
    assert.equal(message.command, 'recording/write');
    const { input } = message;
    writes.push({ owner: message.owner, ...input });
    if (writes.length === 1) {
      throw Object.assign(new Error('Storage owner changed'), {
        code: 'ESTALE',
      });
    }
    assert.ok(input.data instanceof Blob);
    return { length: input.offset + input.data.size };
  });
  t.after(() => sw.restore());
  const writer = new RecordingWriter();
  await writer.open('r-1', { extension: 'mp4' });
  const chunk = new Blob([Uint8Array.of(1, 2, 3)]);
  assert.equal(await writer.write('r-1', chunk, 1000), 10);
  assert.equal(staged.length, 1);
  assert.deepEqual(
    writes.map(({ owner, offset, overwrite }) => ({
      owner,
      offset,
      overwrite,
    })),
    [
      { owner: 'owner-1', offset: 7, overwrite: false },
      { owner: 'owner-2', offset: 7, overwrite: true },
    ],
  );
  assert.equal(writes[1].recording, 'r-1');
  assert.equal(writes[1].draft, undefined);
  assert.equal(await writes[1].data.text(), '\u0001\u0002\u0003');
  await assert.rejects(writer.close('r-1', 1000), /not open in this tab/);
  assert.deepEqual(calls, ['close', 'repair']);
});

test('a recording write keeps failures that are not transitions', async (t) => {
  const { RecordingWriter } = await load();
  const { bindRecordingStore } = await loadClient();
  const { STORAGE_NAME } =
    await import('../application/static/storage-usage.js');
  const draft = { namespace: 'a'.repeat(64), id: crypto.randomUUID() };
  const recordingstore = {
    open: async () => ({ meta: {}, draft }),
    stage: async () => ({ offset: 0 }),
  };
  bindRecordingStore({ api: { recordingstore } });
  t.after(() => bindRecordingStore(null));
  let attempts = 0;
  const sw = fakeServiceWorker(STORAGE_NAME, async () => {
    attempts++;
    throw Object.assign(new Error('Binary is unavailable'), {
      code: 'ENOTFOUND',
    });
  });
  t.after(() => sw.restore());
  const writer = new RecordingWriter();
  await writer.open('r-1', { extension: 'mp4' });
  const chunk = new Blob([Uint8Array.of(1)]);
  await assert.rejects(writer.write('r-1', chunk, 0), { code: 'ENOTFOUND' });
  assert.equal(attempts, 1);
});

test('a write waits for an owner that is slow to answer', async (t) => {
  const { RecordingWriter } = await load();
  const { bindRecordingStore } = await loadClient();
  const { STORAGE_NAME } =
    await import('../application/static/storage-usage.js');
  const recordingstore = {
    open: async () => ({ meta: {}, draft: {} }),
    stage: async () => ({ offset: 0 }),
  };
  bindRecordingStore({ api: { recordingstore } });
  t.after(() => bindRecordingStore(null));
  const timeout = AbortSignal.timeout;
  AbortSignal.timeout = (ms) => timeout(ms === 5000 ? 50 : ms);
  t.after(() => {
    AbortSignal.timeout = timeout;
  });
  let hellos = 0;
  const writes = [];
  const sw = fakeServiceWorker(
    STORAGE_NAME,
    async ({ owner, input }) => {
      writes.push({ owner, offset: input.offset, overwrite: input.overwrite });
      return { length: input.offset + input.data.size };
    },
    { hello: () => ++hellos > 1 },
  );
  t.after(() => sw.restore());
  const writer = new RecordingWriter();
  await writer.open('r-1', { extension: 'mp4' });
  const chunk = new Blob([Uint8Array.of(1, 2)]);
  assert.equal(await writer.write('r-1', chunk, 1000), 2);
  assert.equal(hellos, 2);
  assert.deepEqual(writes, [{ owner: 'owner-1', offset: 0, overwrite: true }]);
});
