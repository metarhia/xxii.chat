'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { openProductStorage } = require('./fixtures/multi-device/storage.js');
const {
  editOptionsOf,
  outputFrameOf,
  drawVideoFrame,
  encodingOf,
} = require('../application/static/video-edit-options.js');
const {
  partsOf,
  remapEdit,
} = require('../application/static/recording-edit-logic.js');
const {
  audioLevels,
  emptyLevels,
  silenceCuts,
} = require('../application/static/video-edit-silence.js');
const {
  rememberDiscard,
  releaseQueue,
  takeDiscard,
  waveformOf,
} = require('../application/static/recording-waveform-worker.js');
const { mp4AudioOf } = require('../application/static/recording-mp4-audio.js');
const {
  audioReader,
} = require('../application/static/recording-audio-reader.js');
const {
  audioCacheOf,
  readAudioCache,
  writeAudioCache,
} = require('../application/static/recording-audio-cache.js');
const {
  lacesOf,
  opusDuration,
  webmAudioOf,
} = require('../application/static/recording-webm-audio.js');
const { sha256Hex } = require('../application/static/hash.js');
const {
  recordingSource,
} = require('../application/static/recording-client.js');
const {
  checkedManifest,
  describeVideo,
  MAX_PIECES,
  PIECE_BYTES,
  POSTER_INDEX,
  VideoPieces,
} = require('../application/static/video-pieces.js');
const { createVideoStore } = require('../application/static/video-store.js');

test('reads AAC packets and respects the MP4 priming edit', async () => {
  const fixture = fs.readFileSync(
    path.join(__dirname, 'fixtures/waveform.mp4'),
  );
  const file = new Blob([fixture]);
  const { config, edit, samples } = await mp4AudioOf(file);
  assert.equal(config.codec, 'mp4a.40.2');
  assert.equal(config.sampleRate, 16000);
  assert.equal(edit.trim, 0.064);
  const packets = [...samples];
  assert.deepEqual(packets.slice(0, 2), [
    { at: 894, size: 19, timestamp: -64000, duration: 64000 },
    { at: 913, size: 4, timestamp: 0, duration: 64000 },
  ]);
  assert.equal(packets.at(-1).timestamp, 960000);
  assert.equal(packets.at(-1).at + packets.at(-1).size, file.size);
});

test('reads MP4 audio offsets above four GiB', async () => {
  const fixture = fs.readFileSync(
    path.join(__dirname, 'fixtures/waveform.mp4'),
  );
  const type = fixture.indexOf('stco');
  assert.equal(fixture.readUInt32BE(type + 8), 1);
  const entry = type + 12;
  const offset = 5 * 1024 ** 3;
  const address = Buffer.alloc(8);
  address.writeBigUInt64BE(BigInt(offset));
  const head = Buffer.concat([
    fixture.subarray(0, entry),
    address,
    fixture.subarray(entry + 4),
  ]);
  for (const name of ['stco', 'stbl', 'minf', 'mdia', 'trak', 'moov']) {
    const size = head.indexOf(name) - 4;
    head.writeUInt32BE(head.readUInt32BE(size) + 4, size);
  }
  head.write('co64', type, 4);
  const file = {
    size: 6 * 1024 ** 3,
    slice(start, end) {
      assert.ok(end <= head.length);
      return new Blob([head.subarray(start, end)]);
    },
  };
  const { samples } = await mp4AudioOf(file);
  assert.equal(samples.next().value.at, offset);
  assert.equal(samples.next().value.at, offset + 19);
});

test('fragmented MP4 audio preserves timestamps and bytes', async () => {
  const packetsOf = async (name) => {
    const data = fs.readFileSync(path.join(__dirname, 'fixtures', name));
    const { samples } = await mp4AudioOf(new Blob([data]));
    const packets = [];
    for await (const { at, size, timestamp, duration } of samples) {
      packets.push({ data: data.subarray(at, at + size), timestamp, duration });
    }
    return packets;
  };
  assert.deepEqual(
    await packetsOf('waveform-fragmented.mp4'),
    await packetsOf('waveform.mp4'),
  );
});

test('separates every WebM lace format and reads Opus frame durations', () => {
  const frames = [[1, 2], [3, 4, 5], [6]];
  const xiph = new Uint8Array([2, 2, 3, ...frames.flat()]);
  const ebml = new Uint8Array([2, 0x82, 0xc0, ...frames.flat()]);
  const fixed = new Uint8Array([2, ...frames.flat()]);
  const laces = (bytes, mode) => lacesOf(bytes, 0, mode).map((a) => [...a]);
  assert.deepEqual(laces(xiph, 1), frames);
  assert.deepEqual(laces(ebml, 3), frames);
  assert.deepEqual(laces(fixed, 2), [
    [1, 2],
    [3, 4],
    [5, 6],
  ]);
  assert.equal(opusDuration(new Uint8Array([0xf8])), 20000);
  assert.equal(opusDuration(new Uint8Array([0xfb, 3])), 60000);
  assert.throws(() => lacesOf(new Uint8Array([2, 6, 1, 2]), 0, 1));
});

test('a six GiB recording serves its final verified HTTP range', async (t) => {
  const size = 6 * 1024 ** 3;
  assert.equal(MAX_PIECES, size / PIECE_BYTES);
  const bytes = new Uint8Array(PIECE_BYTES);
  const hash = await sha256Hex(bytes);
  const hashes = Array(MAX_PIECES).fill(hash);
  const version = 3;
  const mime = 'video/mp4';
  const name = 'Large video';
  const digest =
    '5c32c2b28999325bc5ad39d6530bcb46fbdf1f86375a991b7269764c50b0d109';
  const manifest = {
    version,
    name,
    mime,
    size,
    pieceBytes: PIECE_BYTES,
    hashes,
    digest,
  };
  const fields = [version, name, mime, size, PIECE_BYTES, hashes, digest];
  const id = await sha256Hex(new TextEncoder().encode(JSON.stringify(fields)));
  assert.deepEqual(await checkedManifest(id, manifest), manifest);
  assert.equal(
    await checkedManifest(id, { ...manifest, size: size + 1 }),
    null,
  );
  const source = recordingSource({
    id: 'large',
    extension: 'mp4',
    size,
    mime,
  });
  const start = size - PIECE_BYTES;
  const last = size - 1;
  const request = t.mock.method(
    globalThis,
    'fetch',
    async (url, { headers }) => {
      assert.equal(url, '/recordings/large/program.mp4');
      assert.equal(headers.Range, `bytes=${start}-${last}`);
      return new Response(bytes, {
        status: 206,
        headers: {
          'Content-Length': String(PIECE_BYTES),
          'Content-Range': `bytes ${start}-${last}/${size}`,
        },
      });
    },
  );
  const pieces = new VideoPieces(id, source);
  await pieces.install(manifest);
  assert.equal((await pieces.get(MAX_PIECES - 1)).byteLength, PIECE_BYTES);
  assert.equal(request.mock.callCount(), 1);
  await assert.rejects(
    describeVideo({ size: size + 1 }),
    /between 1 byte and 6 GiB/,
  );
});

test('hashes batched reads in the original piece order', async () => {
  const first = await sha256Hex(new Uint8Array(PIECE_BYTES));
  const extra = new Uint8Array([37]);
  const end = await sha256Hex(extra);
  const data = new Blob([new Uint8Array(32 * PIECE_BYTES), extra]);
  const advances = [];
  const { id, manifest } = await describeVideo(
    data,
    'Batched video',
    'video/mp4',
    (progress) => advances.push(progress),
    new AbortController().signal,
  );
  assert.deepEqual(manifest.hashes, [...Array(32).fill(first), end]);
  const expected = createHash('sha256')
    .update(new Uint8Array(await data.arrayBuffer()))
    .digest('hex');
  assert.equal(manifest.digest, expected);
  assert.deepEqual(await checkedManifest(id, manifest), manifest);
  assert.equal(advances.at(-1), 1);
});

test('partial video grants cover one verified piece', async (t) => {
  const bytes = new Uint8Array(PIECE_BYTES + 37).fill(5);
  const { id, manifest } = await describeVideo(
    new Blob([bytes]),
    'Partial',
    'video/mp4',
    () => {},
    new AbortController().signal,
  );
  const storage = await openProductStorage();
  t.after(() => storage.close());
  let unit;
  let lease;
  let body = bytes.subarray(0, PIECE_BYTES);
  const context = {
    client: new EventEmitter(),
    getStream: () => ({
      size: body.length,
      async *[Symbol.asyncIterator]() {
        yield body;
      },
    }),
  };
  const key = { id, room: 'a'.repeat(64) };
  const transfer = {
    offer(client, reference, options) {
      assert.equal(client, context.client);
      lease = options;
      return { reference };
    },
    download({ destination }) {
      return destination({ digest: manifest.hashes[0], size: 37 });
    },
  };
  createVideoStore({
    storage,
    transfer,
    account: () => null,
    proxy: { register: (name, api) => (unit = api) },
  });
  await unit.install({ ...key, manifest }, context);
  assert.equal(await unit.openTransfer({ ...key, index: 0 }, context), null);
  await assert.rejects(
    unit.openTransfer({ ...key, room: 'b'.repeat(64), index: 0 }, context),
  );
  assert.equal(
    await unit.put({ ...key, index: 0, stream: 'upload' }, context),
    true,
  );
  const source = await unit.openTransfer({ ...key, index: 0 }, context);
  assert.equal(source.reference.digest, manifest.hashes[0]);
  assert.equal(source.reference.size, PIECE_BYTES);
  assert.equal(await storage.binary.has(source.reference), true);
  assert.equal(await unit.openTransfer({ ...key, index: 1 }, context), null);
  body = bytes.slice(PIECE_BYTES);
  body[0] = 1;
  assert.equal(
    await unit.openTransfer({ ...key, index: 1, stream: 'wrong' }, context),
    null,
  );
  await assert.rejects(
    unit.receiveTransfer(
      { ...key, index: 1, device: crypto.randomUUID() },
      context,
    ),
    /manifest/,
  );
  assert.deepEqual((await unit.restore(key, context)).indices, [0]);
  context.client.emit('close');
  await assert.rejects(lease.authorize());
  await lease.dispose();
  assert.equal(await storage.binary.has(source.reference), false);
});

test('a closed video store ends its browser sessions', async (t) => {
  const bytes = new Uint8Array(PIECE_BYTES + 37).fill(5);
  const { id, manifest } = await describeVideo(
    new Blob([bytes]),
    'Closed',
    'video/mp4',
    () => {},
    new AbortController().signal,
  );
  const storage = await openProductStorage();
  t.after(() => storage.close());
  let unit;
  const context = { client: new EventEmitter() };
  const key = { id, room: 'a'.repeat(64) };
  const transfer = { offer: (client, reference) => ({ reference }) };
  const store = createVideoStore({
    storage,
    transfer,
    account: () => null,
    proxy: { register: (name, api) => (unit = api) },
  });
  await unit.install({ ...key, manifest }, context);
  assert.equal(context.client.listenerCount('close'), 1);
  store.close();
  assert.equal(context.client.listenerCount('close'), 0);
  await assert.rejects(
    unit.openTransfer({ ...key, index: 0 }, context),
    /session is unavailable/,
  );
});

test('native thumbnails are scoped to the exact video share', async (t) => {
  const image = Uint8Array.from([255, 216, 255, 224, 19, 24, 255, 217]);
  const poster = { size: image.length, checksum: await sha256Hex(image) };
  const { id, manifest } = await describeVideo(
    new Blob([new Uint8Array([7, 9])]),
    'Video with a poster',
    'video/mp4',
    () => {},
    new AbortController().signal,
    { poster },
  );
  assert.deepEqual(manifest.details.poster, poster);
  const tampered = {
    ...manifest,
    details: { ...manifest.details, poster: null },
  };
  assert.equal(await checkedManifest(id, tampered), null);

  const storage = await openProductStorage();
  t.after(() => storage.close());
  let unit;
  let userId = 'a'.repeat(64);
  let body = image;
  const sent = [];
  const finished = Promise.withResolvers();
  const context = {
    client: new EventEmitter(),
    getStream: () => ({
      size: body.length,
      async *[Symbol.asyncIterator]() {
        yield body;
      },
    }),
    createStream: () =>
      Object.assign(new EventEmitter(), {
        write: (bytes) => sent.push(...bytes) > 0,
        end: () => finished.resolve(),
        terminate: () => finished.reject(new Error('Poster transfer failed')),
      }),
  };
  createVideoStore({
    storage,
    proxy: { register: (name, api) => (unit = api) },
    account: () => ({ userId, deviceId: 'b'.repeat(64) }),
  });
  const key = { id, room: 'c'.repeat(64) };
  const request = { ...key, index: POSTER_INDEX, stream: 'poster' };
  assert.equal(
    (await unit.install({ ...key, manifest }, context)).poster,
    false,
  );
  body = Uint8Array.from(image, (byte, index) => (index === 5 ? 25 : byte));
  assert.equal(await unit.put(request, context), false);
  assert.equal(await unit.get(request, context), false);
  body = image;
  assert.equal(await unit.put(request, context), true);
  assert.equal(await unit.put(request, context), true);
  const { items } = await storage.query({ entity: 'local-video-poster' });
  assert.equal(items.length, 1);
  assert.equal(items[0].data.binary.size, image.length);
  assert.deepEqual(await unit.restore(key, context), {
    manifest,
    complete: false,
    indices: [],
    poster: true,
  });
  const other = { ...request, room: 'd'.repeat(64) };
  assert.equal(await unit.restore(other, context), null);
  assert.equal(await unit.get(other, context), false);
  const original = userId;
  userId = 'e'.repeat(64);
  assert.equal(await unit.restore(key, context), null);
  assert.equal(await unit.get(request, context), false);
  userId = original;
  await unit.restore(key, context);
  assert.equal(await unit.get(request, context), true);
  await finished.promise;
  assert.deepEqual(sent, [...image]);
});

test('resizes and frames turned, cropped video for shorts', () => {
  const part = { width: 1920, height: 1080 };
  const settings = {
    rotation: 90,
    cropLeft: 10,
    cropRight: 10,
    aspect: '9:16',
    framing: 'fill',
    resolution: 720,
    mirror: true,
  };
  const options = editOptionsOf({ options: settings });
  const frame = outputFrameOf(part, options);
  assert.deepEqual(frame, { width: 720, height: 1280 });
  assert.deepEqual(outputFrameOf({ width: 123, height: 83 }, options), {
    width: 54,
    height: 96,
  });
  const draw = [];
  const video = { videoWidth: part.width, videoHeight: part.height };
  const context = {
    canvas: frame,
    fillRect() {},
    save() {},
    restore() {},
    translate: (...args) => draw.push(args),
    scale: (...args) => draw.push(args),
    rotate: (...args) => draw.push(args),
    drawImage: (...args) => draw.push(args),
  };
  drawVideoFrame(context, video, options);
  assert.deepEqual(draw.slice(0, 3), [[360, 640], [-1, 1], [Math.PI / 2]]);
  assert.deepEqual(draw[3].slice(0, 5), [video, 192, 0, 1536, 1080]);
  assert.deepEqual(draw[3].slice(7), [1280, 900]);
});

test('a size limit budgets both streams and rejects impossible targets', () => {
  const frame = { width: 1920, height: 1080 };
  const options = editOptionsOf({ options: { target: 10 } });
  const encoding = encodingOf(frame, 60000, options, true);
  assert.equal(encoding.error, '');
  assert.ok(encoding.bytes <= encoding.maxBytes + 1);
  assert.ok(encoding.audioRate > 0);
  assert.ok(encoding.videoRate < 18000000);
  assert.ok(encodingOf(frame, 7200000, options, true).error);
});

test('reordering keeps cuts', () => {
  const clips = [
    { key: 'a', duration: 3000 },
    { key: 'b', duration: 3000 },
  ];
  const parts = partsOf(clips);
  const draft = { start: 100, end: 6000, cuts: [{ start: 400, end: 600 }] };
  const reordered = partsOf([clips[1], clips[0]]);
  const remapped = remapEdit(draft, parts, reordered);
  assert.deepEqual(remapped.cuts, [
    { start: 3000, end: 3100 },
    { start: 3400, end: 3600 },
  ]);
});

test('malformed and truncated media is rejected', async () => {
  const fixture = fs.readFileSync(
    path.join(__dirname, 'fixtures/waveform.mp4'),
  );
  const cut = new Blob([fixture.subarray(0, 48)]);
  await assert.rejects(mp4AudioOf(cut), /Unsupported MP4 audio layout/);
  const broken = Buffer.from(fixture);
  const size = broken.indexOf('stsz') + 12;
  broken.writeUInt32BE(0xffffffff, size);
  await assert.rejects(mp4AudioOf(new Blob([broken])), /Invalid|Unsupported/);
  const head = new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x81])]);
  await assert.rejects(
    webmAudioOf(head, audioReader(head)),
    /Unsupported WebM audio layout/,
  );
  assert.throws(() => opusDuration(new Uint8Array(0)));
  const trakAt = fixture.indexOf('trak') - 4;
  const trakSize = fixture.readUInt32BE(trakAt);
  const moovAt = fixture.indexOf('moov') - 4;
  const moovSize = fixture.readUInt32BE(moovAt);
  const doubled = Buffer.concat([
    fixture.subarray(0, moovAt + moovSize),
    fixture.subarray(trakAt, trakAt + trakSize),
    fixture.subarray(moovAt + moovSize),
  ]);
  doubled.writeUInt32BE(moovSize + trakSize, moovAt);
  await assert.rejects(
    mp4AudioOf(new Blob([doubled])),
    /Unsupported MP4 audio layout/,
  );
});

test('unverified waveform windows stay unknown', () => {
  const values = emptyLevels(4);
  assert.ok(values.every((value) => Number.isNaN(value)));
  const samples = new Float32Array(800);
  const audio = {
    numberOfChannels: 1,
    length: samples.length,
    sampleRate: 16000,
    getChannelData: () => samples,
  };
  audioLevels(audio, values, new AbortController().signal);
  assert.equal(values[0], 0);
  assert.equal(values[1], 0);
  assert.ok(Number.isNaN(values[2]));
  assert.ok(Number.isNaN(values[3]));
  assert.deepEqual(silenceCuts(values, 200, 1000), []);
});

test('decoder backpressure follows the queue and media time', () => {
  const queued = [
    { bytes: 10, us: 1000 },
    { bytes: 20, us: 2000 },
    { bytes: 30, us: 3000 },
  ];
  const released = releaseQueue(queued, 1);
  assert.deepEqual(released, { bytes: 30, us: 3000 });
  assert.deepEqual(queued, [{ bytes: 30, us: 3000 }]);
  const pending = new Map();
  rememberDiscard(pending, { timestamp: 0, duration: 10000, discard: 100 });
  rememberDiscard(pending, {
    timestamp: 10000,
    duration: 10000,
    discard: 640,
  });
  assert.equal(takeDiscard(pending, 15000), 640);
  assert.equal(takeDiscard(pending, 0), 100);
  assert.equal(takeDiscard(pending, 15000), 0);
  assert.equal(pending.size, 0);
  rememberDiscard(pending, {
    timestamp: 21000,
    duration: 20000,
    discard: 13500,
  });
  assert.equal(takeDiscard(pending, 20000, 40000), 13500);
  assert.equal(takeDiscard(pending, 20000, 40000), 0);
});

test('codec pre-skip is applied to the first frames only', () => {
  const published = [];
  const edit = { lead: 0.05, delay: 0, end: Infinity };
  const wave = waveformOf(1000, edit, (start, values) => {
    published.push(Array.from(values));
  });
  const frame = (timestamp) => ({
    sampleRate: 1000,
    numberOfChannels: 1,
    numberOfFrames: 50,
    timestamp,
    copyTo(data) {
      data.fill(1);
    },
  });
  wave.add(frame(0), 0);
  wave.add(frame(50000), 0);
  wave.add(frame(100000), 0);
  wave.done();
  const values = published.flat();
  const levels = values.filter((value, index) => index % 2 === 0);
  const audible = levels.filter((value) => Number.isFinite(value));
  assert.equal(audible.length, 2);
  assert.ok(audible.every((value) => value === 1));
});

test('unknown waveform samples are not silent cuts', () => {
  const levels = new Float32Array(120);
  for (let at = 0; at < 60; at++) {
    const quiet = (at >= 10 && at < 14) || (at >= 20 && at < 45);
    levels[at * 2] = quiet ? 0.005 : 0.4;
  }
  levels[30 * 2] = Number.NaN;
  assert.deepEqual(silenceCuts(levels, 3000, 1000), []);
  levels.fill(Number.NaN);
  assert.deepEqual(silenceCuts(levels, 3000, 1000), []);
});

test('a finished recording is the analysis cache identity', async (t) => {
  const responses = new Map();
  const cache = {
    async match(url) {
      return responses.get(url)?.clone();
    },
    async put(url, response) {
      responses.set(url, response.clone());
    },
    async keys() {
      return Array.from(responses.keys(), (url) => new Request(url));
    },
    async delete(request) {
      return responses.delete(request.url);
    },
  };
  const origin = new URL('https://recordings.example/');
  const caches = {
    async open(name) {
      assert.equal(name, 'xxii-recording-waveforms-v1');
      return cache;
    },
  };
  const properties = { location: origin, caches };
  for (const [name, value] of Object.entries(properties)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else delete globalThis[name];
    });
  }
  const entry = { id: 'rec', state: 'done', size: 80 };
  const part = { entry, localIndex: 0, duration: 1000 };
  const body = (byte, size = 80) =>
    new File([new Uint8Array(size).fill(byte)], 'a.mp4');
  const open = { ...part, entry: { ...entry, state: 'recording' } };
  assert.equal(await audioCacheOf(open, body(1)), null);
  const folder = { ...part, entry: { ...entry, segments: [] } };
  assert.equal(await audioCacheOf(folder, body(1)), null);
  const first = await audioCacheOf(part, body(1));
  const values = new Float32Array([0.2, 0.4, 0.1, 0.3]);
  await writeAudioCache(first, values, new AbortController().signal);
  const restored = new Float32Array(4);
  assert.equal(await readAudioCache(first, restored), true);
  assert.deepEqual(restored, values);
  const same = await audioCacheOf(part, body(2));
  assert.equal(same.url, first.url);
  assert.equal(await readAudioCache(same, new Float32Array(4)), true);
  const grown = await audioCacheOf(part, body(1, 81));
  assert.notEqual(grown.url, first.url);
  assert.equal(await readAudioCache(grown, new Float32Array(4)), false);
  const cancelled = AbortSignal.abort();
  await assert.rejects(writeAudioCache(grown, values, cancelled), {
    name: 'AbortError',
  });
  assert.deepEqual([...responses.keys()], [first.url]);
});

test('silence detection keeps padding and ignores short gaps', () => {
  const levels = new Float32Array(120);
  for (let at = 0; at < 60; at++) {
    const quiet = (at >= 10 && at < 14) || (at >= 20 && at < 45);
    levels[at * 2] = quiet ? 0.005 : 0.4;
  }
  assert.deepEqual(silenceCuts(levels, 3000, 1000), [
    { start: 1125, end: 2125 },
  ]);
});
