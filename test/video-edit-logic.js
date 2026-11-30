'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const {
  editOptionsOf,
  outputFrameOf,
  drawVideoFrame,
  encodingOf,
} = require('../application/static/video-edit-options.js');
const {
  partsOf,
  timelineOf,
  segmentsOf,
  segmentTimeOf,
  remapEdit,
} = require('../application/static/recording-edit-logic.js');
const { silenceCuts } = require('../application/static/video-edit-silence.js');
const { mp4AudioOf } = require('../application/static/recording-mp4-audio.js');
const {
  lacesOf,
  opusDuration,
} = require('../application/static/recording-webm-audio.js');
const { sha256Hex } = require('../application/static/hash.js');
const {
  checkedManifest,
  describeVideo,
  MAX_PIECES,
  PIECE_BYTES,
  VideoPieces,
} = require('../application/static/video-pieces.js');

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

test('a six GiB video manifest can serve its final piece', async () => {
  const size = 6 * 1024 ** 3;
  assert.equal(MAX_PIECES, size / PIECE_BYTES);
  const bytes = new Uint8Array(PIECE_BYTES);
  const hash = await sha256Hex(bytes);
  const hashes = Array(MAX_PIECES).fill(hash);
  const manifest = { name: 'Large video', mime: 'video/mp4', size, hashes };
  const fields = [manifest.name, manifest.mime, size, hashes];
  const id = await sha256Hex(new TextEncoder().encode(JSON.stringify(fields)));
  assert.deepEqual(await checkedManifest(id, manifest), manifest);
  assert.equal(
    await checkedManifest(id, { ...manifest, size: size + 1 }),
    null,
  );
  const pieces = new VideoPieces(id, {
    slice(start, end) {
      assert.deepEqual([start, end], [size - PIECE_BYTES, size]);
      return new Blob([bytes]);
    },
  });
  await pieces.install(manifest);
  assert.equal((await pieces.get(MAX_PIECES - 1)).byteLength, PIECE_BYTES);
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
  assert.deepEqual(await checkedManifest(id, manifest), manifest);
  assert.equal(advances.at(-1), 1);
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

test('reordering keeps cuts and seeking follows output speed', () => {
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
  const { kept } = timelineOf(6000, remapped);
  const segments = segmentsOf(reordered, kept, 2);
  const { segment, time } = segmentTimeOf(segments, 1550);
  assert.equal(segment.part.key, 'a');
  assert.equal(time, 200);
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
