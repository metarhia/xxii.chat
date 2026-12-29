'use strict';

const assert = require('node:assert/strict');
const harness = require('./harness.js');

const LATE_PACKETS = [
  0, 107, 128, 215, 320, 408, 606, 641, 747, 812, 853, 918, 1023, 1131, 1215,
  1260, 1344, 1409, 1472, 1537, 1605, 1644, 1707, 1807, 1834, 2007, 2105, 2155,
  2239, 2307, 2405, 2412, 2506, 2608, 2706, 2753, 2906, 3007, 3051, 3116, 3178,
  3244, 3286, 3351, 3414, 3478, 3541, 3585, 3648, 3714, 3776, 3841, 3903, 3948,
  4010,
];

const openTab = async (browser) => {
  const { targetId } = await browser.request('Target.createTarget', {
    url: harness.ORIGIN,
  });
  const { sessionId } = await browser.request('Target.attachToTarget', {
    targetId,
    flatten: true,
  });
  await browser.request('Page.bringToFront', {}, sessionId);
  const run = (body) => harness.run(browser, sessionId, body);
  const wait = (body) => harness.wait(browser, sessionId, body);
  await wait(`return app.recordings && app.userId &&
    app.api?.recordingstore && navigator.serviceWorker.controller;`);
  return { targetId, sessionId, run, wait };
};

const open = async (t) => {
  await harness.startCallServer(t);
  const browser = await harness.launch(t, harness.MEDIA_FLAGS);
  const { run } = await openTab(browser);
  return run;
};

const fixture = async (
  mime,
  silent = false,
  pause = false,
  keys = 2000,
  sound = {},
) => {
  const { times = [0, 1.26, 1.76, 2.61, 3.11] } = sound;
  const { late = null, removed = null, aac = null } = sound;
  const { createMuxer } = await import('/recording-edit-mux.js');
  const { avcOf } = await import('/recording-edit-logic.js');
  const { VideoEncoder, VideoFrame, AudioEncoder, AudioData } = globalThis;
  const colors = ['#f00000', '#00f000', '#0000f0', '#f0f000', '#f000f0'];
  const [first, second] = removed ?? [562.5, 937.5];
  const pitches = [375, first, 750, second, 1125];
  const duration = 4200;
  const rate = 48000;
  const frames = 30;
  const OPUS_DELAY = 312;
  const size = { width: 128, height: 72 };
  const container = mime.startsWith('video/webm') ? 'webm' : 'mp4';
  const isAvc = container === 'mp4';
  const isVp9 = mime.includes('vp9');
  const isAac = mime.includes('mp4a');
  const indexAt = (time) => times.findLastIndex((start) => time >= start);
  const chunks = [];
  const webm = isVp9 ? 'vp9' : 'vp8';
  const tracks = [{ kind: 'video', codec: isAvc ? 'avc' : webm, ...size }];
  if (!silent) {
    const codec = isAac ? 'aac' : 'opus';
    tracks.push({ kind: 'audio', codec, sampleRate: rate, channels: 1 });
  }
  const muxer = createMuxer(container, tracks, duration, (bytes) => {
    chunks.push(bytes);
  });
  let failure = null;
  const error = (reason) => {
    failure ??= reason;
  };
  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => muxer.push('video', chunk, meta),
    error,
  });
  const vpx = isVp9 ? 'vp09.00.10.08' : 'vp8';
  videoEncoder.configure({
    codec: isAvc ? avcOf(size) : vpx,
    ...size,
    bitrate: 500000,
    framerate: frames,
    latencyMode: isAvc ? 'realtime' : 'quality',
    avc: isAvc ? { format: 'avc' } : undefined,
  });
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext('2d');
  let nextKey = 0;
  for (let i = 0; i * 1000 < duration * frames; i++) {
    const timestamp = Math.round((i * 1000000) / frames);
    context.fillStyle = colors[indexAt(i / frames)];
    context.fillRect(0, 0, size.width, size.height);
    context.fillStyle = '#fff';
    context.fillRect(i % size.width, 0, 4, 8);
    const frame = new VideoFrame(canvas, { timestamp });
    const keyFrame = timestamp >= nextKey;
    if (keyFrame) nextKey += keys * 1000;
    videoEncoder.encode(frame, { keyFrame });
    frame.close();
  }
  const encoders = [videoEncoder];
  if (aac) {
    const description = Uint8Array.of(0x11, 0x88);
    const bytes = Uint8Array.from(atob(aac), (item) => item.charCodeAt(0));
    let index = -1;
    for (let at = 0; at < bytes.length; index++) {
      const high = (bytes[at + 3] & 3) << 11;
      const size = high | (bytes[at + 4] << 3) | (bytes[at + 5] >> 5);
      const data = bytes.subarray(at + 7, at + size);
      const copyTo = (target) => target.set(data);
      const timestamp = Math.round((index * 1024 * 1000000) / rate);
      const span = Math.round((1024 * 1000000) / rate);
      const packet = { type: 'key', byteLength: data.length, copyTo };
      const chunk = { ...packet, timestamp, duration: span };
      const meta = { decoderConfig: { description } };
      if (index >= 0 && index < 196) muxer.push('audio', chunk, meta);
      at += size;
    }
  } else if (!silent) {
    const head = new Uint8Array(19);
    const view = new DataView(head.buffer);
    head.set(new TextEncoder().encode('OpusHead'));
    head[8] = 1;
    head[9] = 1;
    view.setUint16(10, container === 'mp4' ? 3840 : 0, true);
    view.setUint32(12, rate, true);
    let packets = 0;
    const recorded = { decoderConfig: { description: head } };
    const audioEncoder = new AudioEncoder({
      output: (chunk, meta) => {
        const { type, byteLength, duration: span } = chunk;
        const timestamp = late ? late[packets++] * 1000 : chunk.timestamp;
        if (Number.isNaN(timestamp)) return;
        const copyTo = (data) => chunk.copyTo(data);
        const packet = { type, byteLength, duration: span, timestamp, copyTo };
        muxer.push('audio', packet, isAac ? meta : recorded);
      },
      error,
    });
    audioEncoder.configure({
      codec: isAac ? 'mp4a.40.2' : 'opus',
      sampleRate: rate,
      numberOfChannels: 1,
      bitrate: 128000,
      opus: isAac ? undefined : { frameDuration: 60000 },
    });
    encoders.push(audioEncoder);
    const total = (duration * rate) / 1000;
    const step = isAac ? 1024 : 2880;
    const delay = isAac ? 0 : OPUS_DELAY;
    let phase = 0;
    for (let at = 0; at < total; at += step) {
      const data = new Float32Array(Math.min(step, total - at));
      for (let i = 0; i < data.length; i++) {
        const time = (at + i + delay) / rate;
        const isQuiet = pause && time >= 1 && time < 2.5;
        data[i] = isQuiet ? 0 : Math.sin(phase);
        phase += (2 * Math.PI * pitches[indexAt(time)]) / rate;
      }
      const audio = new AudioData({
        format: 'f32-planar',
        sampleRate: rate,
        numberOfFrames: data.length,
        numberOfChannels: 1,
        timestamp: Math.round((at * 1000000) / rate),
        data,
      });
      audioEncoder.encode(audio);
      audio.close();
    }
  }
  await Promise.all(encoders.map((encoder) => encoder.flush()));
  if (failure) throw failure;
  for (const encoder of encoders) encoder.close();
  muxer.finish();
  return new Blob(chunks, { type: mime });
};

const loadRecording = async (recording) => {
  const { recordingApi } = await import('/recording-client.js');
  const meta = await recordingApi().meta({ recording });
  if (!meta) throw new Error('Recording metadata is unavailable');
  const name = `program.${meta.extension}`;
  const response = await fetch(`/recordings/${recording}/${name}`);
  if (!response.ok) throw new Error('Recording HTTP download failed');
  const file = new File([await response.blob()], name, {
    type: meta.mime,
    lastModified: meta.stopped,
  });
  return { file, meta };
};

const pitchOf = (samples, at, size, turns, level) => {
  let found = null;
  let strength = size * level;
  for (const [index, turn] of turns.entries()) {
    let x = 0;
    let y = 0;
    for (let i = 0; i < size; i++) {
      const phase = 2 * Math.PI * turn * i;
      x += samples[at + i] * Math.cos(phase);
      y += samples[at + i] * Math.sin(phase);
    }
    const power = Math.hypot(x, y);
    if (power <= strength) continue;
    strength = power;
    found = index;
  }
  return found;
};

const inPage = (use) => `(${use})(${pitchOf})`;

const tonesOf = inPage((find) => async (blob, level = 0.08) => {
  const { demuxFile } = await import('/recording-edit-demux.js');
  const { signal } = new AbortController();
  const { audio } = await demuxFile(blob, signal);
  const context = new globalThis.OfflineAudioContext(1, 1, 48000);
  const decoded = await context.decodeAudioData(await blob.arrayBuffer());
  const samples = decoded.getChannelData(0);
  const start = audio.samples[0].time / 1000000;
  const size = 1024;
  const pitches = [8, 12, 16, 20, 24, 40, 48];
  const turns = pitches.map((pitch) => pitch / size);
  const tones = [];
  for (let at = 0; at + size <= samples.length; at += 240) {
    const pitch = pitches[find(samples, at, size, turns, level)] ?? null;
    tones.push([start + (at + size / 2) / 48000, pitch]);
  }
  return tones;
});

const LEVEL_STEP_MS = 10;

const levelsOf = async (blob, step) => {
  const context = new globalThis.OfflineAudioContext(1, 1, 48000);
  const decoded = await context.decodeAudioData(await blob.arrayBuffer());
  const samples = decoded.getChannelData(0);
  const size = step * 48;
  const levels = [];
  for (let at = 0; at + size <= samples.length; at += size) {
    const part = samples.subarray(at, at + size);
    const energy = part.reduce((sum, sample) => sum + sample * sample, 0);
    levels.push(Math.sqrt(energy / size));
  }
  return levels;
};

const removedOf = async (blob) => {
  const context = new globalThis.OfflineAudioContext(1, 1, 48000);
  const decoded = await context.decodeAudioData(await blob.arrayBuffer());
  const samples = decoded.getChannelData(0);
  const size = 1024;
  let most = 0;
  for (const pitch of [40, 48]) {
    for (let at = 0; at + size <= samples.length; at += 120) {
      let x = 0;
      let y = 0;
      for (let i = 0; i < size; i++) {
        const turn = (2 * Math.PI * i) / size;
        const sample = samples[at + i] * (1 - Math.cos(turn));
        x += sample * Math.cos(turn * pitch);
        y += sample * Math.sin(turn * pitch);
      }
      most = Math.max(most, (2 * Math.hypot(x, y)) / size);
    }
  }
  return most;
};

const stairsOf = inPage((find) => async (blob, count, size = 960) => {
  const context = new globalThis.OfflineAudioContext(1, 1, 48000);
  const decoded = await context.decodeAudioData(await blob.arrayBuffer());
  const samples = decoded.getChannelData(0);
  const turns = Array.from({ length: count }, (_, i) => (5 + i) / 480);
  const stairs = [];
  for (let at = 0; at + size <= samples.length; at += size / 2) {
    const step = find(samples, at, size, turns, 0.05);
    if (step !== null) stairs.push([at / 48, step]);
  }
  return stairs;
});

const leadOf = async (blob) => {
  const { demuxFile } = await import('/recording-edit-demux.js');
  const { audio } = await demuxFile(blob, new AbortController().signal);
  return audio.sound.lead / 1000000;
};

const inspect = async (blob, videoOnly = false, detect = null) => {
  const video = document.createElement('video');
  const url = URL.createObjectURL(blob);
  const frame = document.createElement('canvas');
  frame.width = 1;
  frame.height = 1;
  const context = frame.getContext('2d', { willReadFrequently: true });
  const frames = [];
  let callback;
  try {
    const ready = new Promise((resolve, reject) => {
      video.onloadeddata = resolve;
      video.onerror = () => reject(new Error(video.error.message));
    });
    video.src = url;
    await ready;
    const stream = video.captureStream();
    const hasAudio = stream.getAudioTracks().length > 0;
    stream.getTracks().forEach((track) => track.stop());
    video.muted = true;
    const sample = (now, { mediaTime }) => {
      context.drawImage(video, 64, 36, 1, 1, 0, 0, 1, 1);
      const pixel = context.getImageData(0, 0, 1, 1).data;
      const color = Array.from(pixel.subarray(0, 3), (value) => +(value > 100));
      frames.push([mediaTime, color.join('')]);
      callback = video.requestVideoFrameCallback(sample);
    };
    callback = video.requestVideoFrameCallback(sample);
    const ended = new Promise((resolve) => {
      video.onended = resolve;
    });
    await video.play();
    await ended;
    const duration = video.duration;
    const sought = new Promise((resolve) => {
      video.onseeked = resolve;
    });
    video.currentTime = duration / 2;
    await sought;
    const tones = videoOnly ? [] : await detect(blob);
    return {
      duration,
      seek: video.currentTime,
      frames,
      tones,
      hasAudio,
      width: video.videoWidth,
      height: video.videoHeight,
    };
  } finally {
    video.cancelVideoFrameCallback(callback);
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
};

const playedOf = inPage((find) => async (blob) => {
  const video = document.createElement('video');
  const url = URL.createObjectURL(blob);
  const audio = new globalThis.AudioContext({ sampleRate: 48000 });
  const analyser = audio.createAnalyser();
  const size = 1024;
  analyser.fftSize = size;
  const mute = audio.createGain();
  mute.gain.value = 0;
  audio.createMediaElementSource(video).connect(analyser).connect(mute);
  mute.connect(audio.destination);
  const frame = document.createElement('canvas');
  frame.width = 1;
  frame.height = 1;
  const context = frame.getContext('2d', { willReadFrequently: true });
  const samples = new Float32Array(size);
  const pitches = [8, 12, 16, 20, 24];
  const turns = pitches.map((pitch) => pitch / size);
  const tones = [];
  const frames = [];
  const listen = () => {
    const time = video.currentTime - size / 96000;
    analyser.getFloatTimeDomainData(samples);
    tones.push([time, pitches[find(samples, 0, size, turns, 0.08)] ?? null]);
  };
  const look = (now, { mediaTime }) => {
    context.drawImage(video, 64, 36, 1, 1, 0, 0, 1, 1);
    const pixel = context.getImageData(0, 0, 1, 1).data;
    const color = Array.from(pixel.subarray(0, 3), (value) => +(value > 100));
    frames.push([mediaTime, color.join('')]);
    video.requestVideoFrameCallback(look);
  };
  try {
    await audio.resume();
    video.src = url;
    video.requestVideoFrameCallback(look);
    const ended = new Promise((resolve, reject) => {
      video.onended = resolve;
      video.onerror = () => reject(new Error(video.error.message));
    });
    await video.play();
    const timer = setInterval(listen, 10);
    await ended;
    clearInterval(timer);
    return { tones, frames };
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
    await audio.close();
  }
});

const PLACE = 20;

const assertMedia = (t, result, duration, seams, options = {}) => {
  const { silent = false, quiet = 0 } = options;
  const { early = PLACE, late = PLACE, sync = PLACE } = options;
  const { frames, tones } = result;
  const colors = ['100', '001', '101'];
  const pitches = [8, 16, 24];
  const firstOf = (samples) =>
    Object.fromEntries(
      [...new Set(samples.map(([, marker]) => marker))].map((marker) => [
        marker,
        samples.find(([, value]) => value === marker)[0],
      ]),
    );
  const transitionOf = (samples, marker) => {
    const index = samples.findIndex(([, value]) => value === marker);
    if (index < 0) return null;
    const after = samples[index][0];
    return { before: samples[index - 1]?.[0] ?? after, after };
  };
  t.diagnostic(
    JSON.stringify({
      duration: result.duration,
      frames: frames.length,
      picture: firstOf(frames),
      tones: firstOf(tones.filter(([, pitch]) => pitch !== null)),
    }),
  );
  assert.equal(result.width, 128);
  assert.equal(result.height, 72);
  assert.equal(result.hasAudio, !silent);
  assert.ok(Math.abs(result.duration - duration) <= 0.1, result.duration);
  assert.ok(Math.abs(result.seek - duration / 2) <= 0.1, result.seek);
  assert.ok(frames.length / duration >= 12, frames.length);
  assert.ok(frames.every(([, color]) => colors.includes(color)));
  assert.ok(tones.every(([, pitch]) => ![12, 20].includes(pitch)));
  const errors = seams.map((seam, index) => {
    const picture = transitionOf(frames, colors[index + 1]);
    assert.ok(picture, 'kept picture marker');
    const tone = transitionOf(tones, pitches[index + 1]);
    if (!silent) assert.ok(tone, 'kept tone marker');
    const video = Math.round((picture.after - seam) * 1000);
    const audio = tone ? Math.round((tone.after - seam) * 1000) : null;
    assert.ok(Math.abs(video) <= 100, `picture seam error ${video} ms`);
    if (!silent) {
      const isPlaced = audio >= -early && audio <= late + quiet;
      assert.ok(isPlaced, `tone seam error ${audio} ms`);
      const ahead = picture.before - tone.after;
      const behind = tone.before - picture.after - quiet / 1000;
      const apart = Math.round(1000 * Math.max(0, ahead, behind));
      assert.ok(apart <= sync, `picture and tone differ by ${apart} ms`);
    }
    return { video, audio };
  });
  assert.ok(frames.some(([, color]) => color === colors[0]));
  if (!silent) assert.ok(tones.some(([, pitch]) => pitch === pitches[0]));
  t.diagnostic(JSON.stringify({ duration: result.duration, errors }));
};

const EDGE = 0.003;
const OTHER_RATE = 44100;
const QUIET = 0.02;

const spansOf = (tones) => {
  const spans = [];
  let last;
  for (const [time, pitch] of tones) {
    if (pitch !== last) spans.push({ pitch, start: time * 1000, end: 0 });
    last = pitch;
    spans.at(-1).end = time * 1000;
  }
  return spans.filter(({ pitch }) => pitch !== null);
};

const leadFor = (run, extension) =>
  run(`
    const { editFormatOf } = await import('/recording-edit-render.js');
    const { FORMATS } = await import('/recorder.js');
    const format = editFormatOf(true, FORMATS.filter(
      item => item.extension === ${JSON.stringify(extension)},
    ));
    if (!format || !globalThis.VideoEncoder) return null;
    return (${leadOf})(await (${fixture})(format.mime));
  `);

const LATE_FROM = 10;
const REMOVED = [1875, 2250];
const REMOVED_LEVEL = 0.05;

const edgeSound = (lead) => {
  const from = (time) => time + EDGE;
  const until = (time) => time + lead - EDGE;
  const late = Array.from(
    { length: 70 },
    (_, i) => i * 60 + (i < LATE_FROM ? 0 : 500),
  );
  const removed = REMOVED;
  const even = [0, from(1.11), until(1.91), from(2.46), until(3.26)];
  const holed = [0, from(0.61), until(1.91), 9, 9];
  const crossing = [0, from(0.6), until(1.91), 9, 9];
  return {
    even: { times: even, removed },
    holed: { times: holed, late, removed },
    crossing: { times: crossing, late, removed },
  };
};

const EDGE_CUTS = {
  even: [
    { start: 1110, end: 1910 },
    { start: 2460, end: 3260 },
  ],
  holed: [{ start: 1110, end: 1910 }],
  crossing: [{ start: 900, end: 1910 }],
};

const editEdges = (extension, name, save, { lead, speed = 1 }) => `
  const { editFormatOf, renderEdit } =
    await import('/recording-edit-render.js');
  const { codecEdit } = await import('/recording-edit-codec.js');
  const logic = await import('/recording-edit-logic.js');
  const { readPart, PartPlayer } = await import('/recording-edit-media.js');
  const { FORMATS } = await import('/recorder.js');
  const format = editFormatOf(true, FORMATS.filter(
    item => item.extension === ${JSON.stringify(extension)},
  ));
  if (!format || !globalThis.VideoEncoder) return null;
  const signal = new AbortController().signal;
  const sound = ${JSON.stringify(edgeSound(lead)[name])};
  const blob = await (${fixture})(format.mime, false, false, 500, sound);
  const source = async () => blob;
  const player = new PartPlayer(document.createElement('video'), source);
  const part = await readPart(player, { index: 0 }, signal);
  player.clear();
  const cuts = ${JSON.stringify(EDGE_CUTS[name])};
  const timeline = logic.timelineOf(part.duration,
    { start: 0, end: part.duration, cuts });
  if (timeline.error) throw new Error(timeline.error);
  timeline.duration = Math.round(timeline.duration / ${speed});
  const chunks = [];
  const { AudioContext } = globalThis;
  globalThis.AudioContext = class extends AudioContext {
    constructor() {
      super({ sampleRate: ${OTHER_RATE} });
    }
  };
  const saved = await ${save}({
    parts: logic.partsOf([part]), timeline, source, signal, format,
    options: { speed: ${speed} }, write: async chunk => chunks.push(chunk),
  }).finally(() => {
    globalThis.AudioContext = AudioContext;
  });
  if (!saved) return null;
  const output = new Blob(chunks, { type: saved.mime });
  return {
    tones: await (${tonesOf})(output),
    removed: await (${removedOf})(output),
    levels: await (${levelsOf})(output, ${LEVEL_STEP_MS}),
  };
`;

module.exports = {
  QUIET,
  EDGE,
  PLACE,
  leadOf,
  leadFor,
  stairsOf,
  EDGE_CUTS,
  LEVEL_STEP_MS,
  REMOVED_LEVEL,
  spansOf,
  editEdges,
  removedOf,
  LATE_PACKETS,
  open,
  openTab,
  fixture,
  loadRecording,
  inspect,
  tonesOf,
  playedOf,
  assertMedia,
};
