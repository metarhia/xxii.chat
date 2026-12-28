'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  open,
  fixture,
  inspect,
  tonesOf,
  playedOf,
  assertMedia,
  LATE_PACKETS,
  QUIET,
  EDGE,
  PLACE,
  leadFor,
  stairsOf,
  spansOf,
  editEdges,
  LEVEL_STEP_MS,
  REMOVED_LEVEL,
} = require('./recording-edit-fixture.js');

const PACKET = 60;
const MEMORY = 28;
const FADE = 50;
const SYNC = 100;
const QUIET_MINUTES = 5;
const MOST_QUEUED = 140;
const STOP_AT = 30;
const MOST_AFTER = 3;

const quietOf = (lead) => MEMORY + PACKET + lead * 1000;

const copySound = (extension, copy, sound, isPlayed) => `
  const { editFormatOf } = await import('/recording-edit-render.js');
  const { smartRemux } = await import('/recording-smart-cut.js');
  const { copyRemux, planRemux } = await import('/recording-remux.js');
  const logic = await import('/recording-edit-logic.js');
  const { FORMATS } = await import('/recorder.js');
  const format = editFormatOf(true, FORMATS.filter(
    item => item.extension === ${JSON.stringify(extension)},
  ));
  if (!format || !globalThis.VideoEncoder) return null;
  const signal = new AbortController().signal;
  const sound = ${JSON.stringify(sound)};
  const blob = await (${fixture})(format.mime, false, false, 500, sound);
  const timeline = logic.timelineOf(4200, ${JSON.stringify(copy.draft)});
  const plan = await ${copy.plan}(
    blob, format.extension, timeline, 4200, signal,
  );
  const chunks = [];
  await copyRemux(blob, plan, async chunk => {
    chunks.push(chunk.slice());
  }, signal);
  const output = new Blob(chunks, { type: format.mime });
  const level = ${isPlayed} ? undefined : ${QUIET};
  const tones = await (${tonesOf})(output, level);
  const played = ${isPlayed} ? await (${playedOf})(output) : null;
  return { tones, played };
`;

const assertSpans = (spans, expected) => {
  const pitches = (items) => items.map(({ pitch }) => pitch);
  assert.deepEqual(pitches(spans), pitches(expected));
  for (const [i, { start, end }] of expected.entries()) {
    const span = spans[i];
    assert.ok(Math.abs(span.start - start) <= PLACE, `${span.start} ${start}`);
    assert.ok(Math.abs(span.end - end) <= PLACE, `${span.end} ${end}`);
  }
};

const COPIES = [
  {
    plan: 'smartRemux',
    draft: {
      start: 300,
      end: 4020,
      cuts: [
        { start: 1110, end: 1950 },
        { start: 2460, end: 3210 },
      ],
    },
    edges: [0, 1.11, 1.95, 2.46, 3.21],
    changes: [0, 0.7, 1.5, 2.2, 3],
    kept: [
      [0, 810],
      [810, 1320],
      [1320, 2130],
    ],
    changed: [400, 1060],
  },
  {
    plan: 'planRemux',
    draft: {
      start: 0,
      end: 4200,
      cuts: [
        { start: 1000, end: 2000 },
        { start: 2500, end: 3500 },
      ],
    },
    edges: [0, 1, 2, 2.5, 3.5],
    changes: [0, 0.7, 1.5, 2.2, 3],
    kept: [
      [0, 1000],
      [1000, 1500],
      [1500, 2200],
    ],
    changed: [700, 1200],
  },
];

test(
  'copied sound is silent at the edges of a cut and in place between them',
  {
    timeout: 90000,
  },
  async (t) => {
    const run = await open(t);
    for (const extension of ['mp4', 'webm']) {
      for (const copy of COPIES) {
        await t.test(`${copy.plan} ${extension}`, async (t) => {
          const { edges, changes, kept, changed } = copy;
          const lead = await leadFor(run, extension);
          const quiet = quietOf(lead);
          const copyWith = (sound, isPlayed = false) =>
            run(copySound(extension, copy, sound, isPlayed));
          const removed = edges.map((time, i) => {
            if (i === 0) return 0;
            const isEnd = i % 2 === 0;
            return isEnd ? time + lead - EDGE : time + EDGE;
          });
          const cut = await copyWith({ times: removed });
          if (!cut) return void t.skip('WebCodecs encoder unavailable');
          const spans = spansOf(cut.tones);
          t.diagnostic(JSON.stringify(spans));
          assert.deepEqual(
            spans.map(({ pitch }) => pitch),
            [8, 16, 24],
          );
          for (const [i, { start, end }] of spans.entries()) {
            const [from, to] = kept[i];
            const latest = from + quiet + FADE;
            assert.ok(start >= from - PLACE, `${start} ms before ${from}`);
            assert.ok(start <= latest, `${start} ms at ${from}`);
            assert.ok(end <= to + PLACE, `${end} ms after ${to}`);
            assert.ok(end >= to - PACKET - PLACE, `${end} ms at ${to}`);
          }
          const { tones, played } = await copyWith({ times: changes }, true);
          const moved = spansOf(tones);
          const startOf = (items, value) =>
            items.find(([, marker]) => marker === value)[0] * 1000;
          const seams = [
            [12, '010'],
            [20, '110'],
          ].map(([pitch, color]) => ({
            tone: moved.find((span) => span.pitch === pitch).start,
            heard: startOf(played.tones, pitch),
            seen: startOf(played.frames, color),
          }));
          t.diagnostic(JSON.stringify(seams));
          for (const [i, { tone, heard, seen }] of seams.entries()) {
            const error = Math.abs(tone - changed[i]);
            assert.ok(error <= PLACE, `${error} ms at ${changed[i]}`);
            const apart = Math.abs(heard - seen);
            assert.ok(apart <= SYNC, `sound and picture ${apart} ms apart`);
          }
          const late = await copyWith({ times: edges, late: LATE_PACKETS });
          const pitches = spansOf(late.tones).map(({ pitch }) => pitch);
          assert.ok(pitches.includes(8));
          assert.ok(!pitches.includes(12) && !pitches.includes(20), pitches);
        });
      }
    }
  },
);

test(
  'WebCodecs keeps nothing that is heard or stamped inside a cut',
  {
    timeout: 90000,
  },
  async (t) => {
    const run = await open(t);
    for (const extension of ['mp4', 'webm']) {
      await t.test(extension, async (t) => {
        const seconds = await leadFor(run, extension);
        if (seconds === null) return void t.skip('no WebCodecs encoder');
        const lead = seconds * 1000;
        const save = async (name, speed = 1) => {
          const options = { lead: seconds, speed };
          const body = editEdges(extension, name, 'codecEdit', options);
          const { tones, removed, levels } = await run(body);
          assert.ok(removed < REMOVED_LEVEL, `${name}: ${removed}`);
          for (const { start, end } of spansOf(tones)) {
            const from = Math.ceil((start + FADE) / LEVEL_STEP_MS);
            const inside = levels.slice(from, (end - FADE) / LEVEL_STEP_MS);
            const isEven = inside.every((level) => level > 0.6 && level < 0.8);
            assert.ok(isEven, `${name} at ${speed}: ${inside}`);
          }
          return tones;
        };
        const even = await save('even');
        const spans = spansOf(even);
        t.diagnostic(JSON.stringify(spans));
        const expected = [
          { pitch: 8, start: 0, end: 1110 },
          { pitch: 16, start: 1110 + lead, end: 1660 },
          { pitch: 24, start: 1660 + lead, end: 2600 },
        ];
        assertSpans(spans, expected);
        const holed = await save('holed');
        const placed = spansOf(holed);
        t.diagnostic(JSON.stringify(placed));
        assertSpans(placed, [
          { pitch: 8, start: 0, end: 600 },
          { pitch: 8, start: 1100, end: 1110 },
          { pitch: 16, start: 1610 + lead, end: 3400 },
        ]);
        const crossed = spansOf(await save('crossing'));
        t.diagnostic(JSON.stringify(crossed));
        assertSpans(crossed, [
          { pitch: 8, start: 0, end: 600 },
          { pitch: 16, start: 1400 + lead, end: 3190 },
        ]);
        for (const speed of [0.5, 1.5, 2]) {
          const paced = spansOf(await save('even', speed));
          t.diagnostic(JSON.stringify({ speed, paced }));
          const scaled = expected.map(({ pitch, start, end }) => ({
            pitch,
            start: start / speed,
            end: end / speed,
          }));
          assertSpans(paced, scaled);
        }
      });
    }
  },
);

const longSilence = (speed, stopAt = 0) => `
  const { codecEdit } = await import('/recording-edit-codec.js');
  const { createMuxer } = await import('/recording-edit-mux.js');
  const logic = await import('/recording-edit-logic.js');
  const { VideoEncoder, VideoFrame, AudioEncoder, AudioData } = globalThis;
  if (!VideoEncoder) return null;
  const duration = ${QUIET_MINUTES} * 60000;
  const size = { width: 128, height: 72 };
  const pieces = [];
  const muxer = createMuxer('webm', [
    { kind: 'video', codec: 'vp8', ...size },
    { kind: 'audio', codec: 'opus', sampleRate: 48000, channels: 1 },
  ], duration, bytes => pieces.push(bytes));
  const encoderOf = (Encoder, kind) => new Encoder({
    output: (chunk, meta) => muxer.push(kind, chunk, meta),
    error: reason => { throw reason; },
  });
  const pictures = encoderOf(VideoEncoder, 'video');
  pictures.configure({ codec: 'vp8', ...size, bitrate: 100000 });
  const canvas = new OffscreenCanvas(size.width, size.height);
  canvas.getContext('2d').fillRect(0, 0, 9, 9);
  for (let ms = 0; ms < duration; ms += 5000) {
    const frame = new VideoFrame(canvas, { timestamp: ms * 1000 });
    pictures.encode(frame, { keyFrame: true });
    frame.close();
  }
  await pictures.flush();
  const sounds = encoderOf(AudioEncoder, 'audio');
  const layout = { sampleRate: 48000, numberOfChannels: 1 };
  sounds.configure({ codec: 'opus', ...layout, bitrate: 64000 });
  const tone = new AudioData({
    ...layout, format: 'f32-planar', numberOfFrames: 48000, timestamp: 0,
    data: Float32Array.from({ length: 48000 }, (_, i) => Math.sin(i / 20)),
  });
  sounds.encode(tone);
  await sounds.flush();
  muxer.finish();
  const blob = new Blob(pieces, { type: 'video/webm' });
  const part = { index: 0, duration, ...size, audio: true };
  const draft = { start: 0, end: duration, cuts: [] };
  const timeline = logic.timelineOf(duration, draft);
  timeline.duration = Math.round(duration / ${speed});
  const abort = new AbortController();
  const { encode } = AudioEncoder.prototype;
  let queued = 0;
  let packets = 0;
  let stoppedAt = 0;
  AudioEncoder.prototype.encode = function(data) {
    encode.call(this, data);
    packets += data.numberOfFrames / 48000;
    queued = Math.max(queued, this.encodeQueueSize);
    if (!${stopAt} || stoppedAt || packets < ${stopAt}) return;
    stoppedAt = packets;
    abort.abort(new Error('stopped'));
  };
  let written = 0;
  let reason = '';
  await codecEdit({
    parts: logic.partsOf([part]), timeline, signal: abort.signal,
    format: { mime: 'video/webm;codecs=vp8,opus', extension: 'webm' },
    source: async () => blob, options: { speed: ${speed} },
    write: async chunk => { written += chunk.size; },
  }).catch(error => { reason = error.message; });
  AudioEncoder.prototype.encode = encode;
  const after = stoppedAt ? packets - stoppedAt : 0;
  return { queued, seconds: Math.round(packets), written, reason, after };
`;

test(
  'a long stretch without sound neither fills the encoder nor stops the page',
  {
    timeout: 120000,
  },
  async (t) => {
    const run = await open(t);
    for (const speed of [1, 0.5]) {
      await t.test(`at ${speed}`, async (t) => {
        const result = await run(longSilence(speed));
        if (!result) return void t.skip('WebCodecs encoder unavailable');
        t.diagnostic(JSON.stringify(result));
        const { reason, seconds, queued, written } = result;
        assert.equal(reason, '');
        assert.equal(seconds, (QUIET_MINUTES * 60) / speed);
        assert.ok(written > 0);
        assert.ok(queued <= MOST_QUEUED, `${queued} packets wait`);
        const stopped = await run(longSilence(speed, STOP_AT));
        t.diagnostic(JSON.stringify(stopped));
        assert.equal(stopped.reason, 'stopped');
        assert.ok(stopped.after <= MOST_AFTER, `${stopped.after} s`);
      });
    }
  },
);

test(
  'WebCodecs saves the exact kept length faster than playback',
  {
    timeout: 90000,
  },
  async (t) => {
    const run = await open(t);
    for (const extension of ['mp4', 'webm']) {
      await t.test(extension, async (t) => {
        const result = await run(`
        const { editFormatOf } = await import('/recording-edit-render.js');
        const { codecEdit } = await import('/recording-edit-codec.js');
        const logic = await import('/recording-edit-logic.js');
        const { readPart, PartPlayer } =
          await import('/recording-edit-media.js');
        const { FORMATS } = await import('/recorder.js');
        const format = editFormatOf(true, FORMATS.filter(
          item => item.extension === ${JSON.stringify(extension)},
        ));
        if (!format) return null;
        const signal = new AbortController().signal;
        const blob = await (${fixture})(format.mime);
        const source = async () => blob;
        const player = new PartPlayer(document.createElement('video'), source);
        const part = await readPart(player, { index: 0 }, signal);
        player.clear();
        const parts = logic.partsOf([part]);
        const cuts = [{ start: 1110, end: 1910 }, { start: 2460, end: 3260 }];
        const draft = { start: 300, end: 4020, cuts };
        const timeline = logic.timelineOf(part.duration, draft);
        if (timeline.error) throw new Error(timeline.error);
        const chunks = [];
        const started = performance.now();
        const saved = await codecEdit({
          parts, timeline, source, signal, format,
          write: async chunk => chunks.push(chunk),
        });
        if (!saved) return null;
        const elapsed = performance.now() - started;
        const output = new Blob(chunks, { type: saved.mime });
        const media = await (${inspect})(output, false, ${tonesOf});
        return { ...media, elapsed, poster: saved.poster?.size ?? 0 };
      `);
        if (!result) return void t.skip('WebCodecs encoder unavailable');
        const lead = await leadFor(run, extension);
        assertMedia(t, result, 2.12, [0.81, 1.36], { quiet: lead * 1000 });
        assert.ok(Math.abs(result.duration - 2.12) < 0.002, result.duration);
        assert.ok(result.elapsed < 2120, `${result.elapsed} ms`);
        assert.ok(result.poster > 0);
      });
    }
  },
);

test(
  'smart cut copies whole GOPs and keeps the exact kept length',
  {
    timeout: 90000,
  },
  async (t) => {
    const run = await open(t);
    for (const extension of ['mp4', 'webm']) {
      await t.test(extension, async (t) => {
        const result = await run(`
        const { editFormatOf } = await import('/recording-edit-render.js');
        const { smartRemux } = await import('/recording-smart-cut.js');
        const { copyRemux } = await import('/recording-remux.js');
        const logic = await import('/recording-edit-logic.js');
        const { readPart, PartPlayer } =
          await import('/recording-edit-media.js');
        const { FORMATS } = await import('/recorder.js');
        const format = editFormatOf(true, FORMATS.filter(
          item => item.extension === ${JSON.stringify(extension)},
        ));
        if (!format || !globalThis.VideoEncoder) return null;
        const signal = new AbortController().signal;
        const blob = await (${fixture})(format.mime, false, false, 500);
        const source = async () => blob;
        const player = new PartPlayer(document.createElement('video'), source);
        const part = await readPart(player, { index: 0 }, signal);
        player.clear();
        const cuts = [{ start: 1110, end: 1910 }, { start: 2460, end: 3260 }];
        const draft = { start: 300, end: 4020, cuts };
        const timeline = logic.timelineOf(part.duration, draft);
        if (timeline.error) throw new Error(timeline.error);
        const plan = await smartRemux(
          blob, format.extension, timeline, part.duration, signal,
        );
        const chunks = [];
        await copyRemux(blob, plan, async chunk => {
          chunks.push(chunk.slice());
        }, signal);
        const output = new Blob(chunks, { type: format.mime });
        const media = await (${inspect})(output, false, ${tonesOf});
        return { ...media, size: output.size, planned: plan.size };
      `);
        if (!result) return void t.skip('WebCodecs encoder unavailable');
        assert.equal(result.size, result.planned);
        assertMedia(t, result, 2.12, [0.81, 1.36], {
          quiet: quietOf(await leadFor(run, extension)) + FADE,
        });
        assert.ok(Math.abs(result.duration - 2.12) < 0.002, result.duration);
      });
    }
  },
);

const recordTones = async (mimeType) => {
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 180;
  const context = canvas.getContext('2d');
  const paint = () => {
    context.fillStyle = `hsl(${(performance.now() / 10) % 360} 80% 50%)`;
    context.fillRect(0, 0, 320, 180);
  };
  const audio = new globalThis.AudioContext({ sampleRate: 48000 });
  await audio.resume();
  const oscillator = audio.createOscillator();
  const output = audio.createMediaStreamDestination();
  oscillator.connect(output);
  const begin = audio.currentTime;
  for (let i = 0; i < 80; i++) {
    oscillator.frequency.setValueAtTime(500 + 100 * i, begin + i * 0.1);
  }
  oscillator.start();
  const stream = canvas.captureStream(30);
  stream.addTrack(output.stream.getAudioTracks()[0]);
  const recorder = new globalThis.MediaRecorder(stream, {
    mimeType,
    videoKeyFrameIntervalDuration: 500,
  });
  const chunks = [];
  recorder.ondataavailable = ({ data }) => chunks.push(data);
  const stopped = new Promise((resolve) => {
    recorder.onstop = resolve;
  });
  const timer = setInterval(paint, 30);
  recorder.start(500);
  await new Promise((resolve) => {
    setTimeout(resolve, 4500);
  });
  recorder.stop();
  await stopped;
  clearInterval(timer);
  for (const track of stream.getTracks()) track.stop();
  await audio.close();
  return new Blob(chunks, { type: mimeType });
};

test(
  'a copy of a live recording holds nothing of the cut',
  {
    timeout: 90000,
  },
  async (t) => {
    const run = await open(t);
    for (const extension of ['mp4', 'webm']) {
      await t.test(extension, async (t) => {
        const result = await run(`
        const { editFormatOf } = await import('/recording-edit-render.js');
        const { smartRemux } = await import('/recording-smart-cut.js');
        const { copyRemux } = await import('/recording-remux.js');
        const { demuxFile } = await import('/recording-edit-demux.js');
        const logic = await import('/recording-edit-logic.js');
        const { FORMATS } = await import('/recorder.js');
        const format = editFormatOf(true, FORMATS.filter(
          item => item.extension === ${JSON.stringify(extension)},
        ));
        if (!format || !globalThis.VideoEncoder) return null;
        const signal = new AbortController().signal;
        const blob = await (${recordTones})(format.mime);
        const { video, audio } = await demuxFile(blob, signal);
        const duration = Math.round(video.samples.at(-1).time / 1000);
        const cuts = [{ start: 1500, end: 2700 }];
        const timeline = logic.timelineOf(duration,
          { start: 0, end: duration, cuts });
        const plan = await smartRemux(
          blob, format.extension, timeline, duration, signal,
        );
        const chunks = [];
        await copyRemux(blob, plan, async chunk => {
          chunks.push(chunk.slice());
        }, signal);
        const output = new Blob(chunks, { type: format.mime });
        const stairsOf = ${stairsOf};
        return {
          duration,
          source: await stairsOf(blob, 80),
          copy: await stairsOf(output, 80),
          times: audio.samples.map(({ time }) => time / 1000),
        };
      `);
        if (!result) return void t.skip('format encoder unavailable');
        const { source, copy, times, duration } = result;
        const heard = new Set(copy.map(([, step]) => step));
        const isRemoved = (from, to) => from >= 1500 && to <= 2700;
        const lost = new Set();
        for (const step of new Set(source.map(([, value]) => value))) {
          const at = source.filter(([, value]) => value === step);
          const from = at[0][0];
          const to = at.at(-1)[0] + 20;
          const stamp = (time) => {
            const index = Math.floor(time / PACKET);
            return times[Math.min(index, times.length - 1)] + (time % PACKET);
          };
          if (isRemoved(from, to) || isRemoved(stamp(from), stamp(to))) {
            lost.add(step);
          }
        }
        t.diagnostic(JSON.stringify({ duration, lost: lost.size }));
        assert.ok(lost.size > 0);
        assert.ok(heard.size > 0);
        assert.deepEqual(
          [...heard].filter((step) => lost.has(step)),
          [],
        );
      });
    }
  },
);
