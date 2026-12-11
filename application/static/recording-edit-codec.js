import { lowerBound, segmentsOf } from './recording-edit-logic.js';
import { editOptionsOf, outputFrameOf } from './video-edit-options.js';
import { drawVideoFrame, encodingOf } from './video-edit-options.js';
import { posterOf } from './recording-edit-render.js';
import {
  DemuxError,
  demuxFile,
  blockReaderOf,
} from './recording-edit-demux.js';
import { createMuxer } from './recording-edit-mux.js';
import { TRANSFER_BYTES } from './recorder.js';

const KEY_FRAME_US = 2000000;
const AUDIO_PRE_ROLL_US = 100000;
const MAX_PENDING_BYTES = 64 * 1024 * 1024;
const MAX_VIDEO_QUEUE = 8;
const MAX_AUDIO_QUEUE = 32;
const WAKE_MS = 50;
const AVC_LEVELS = [
  [3600, '1f'],
  [8192, '28'],
  [22080, '32'],
  [36864, '33'],
];

const ENCODERS = { vp8: 'vp8', vp9: 'vp09.00.10.08' };
const POSTER_SIZE = 480;

class CodecError extends Error {}

const codecsOf = (mime) =>
  (/codecs=([^;]+)/.exec(mime)?.[1] ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);

const avcOf = ({ width, height }) => {
  const blocks = Math.ceil(width / 16) * Math.ceil(height / 16);
  const level = AVC_LEVELS.find(([max]) => blocks <= max)?.[1] ?? '34';
  return `avc1.6400${level}`;
};

const supported = async (Codec, config) => {
  try {
    return (await Codec.isConfigSupported(config)).supported === true;
  } catch {
    return false;
  }
};

const videoSetupOf = async (container, format, frame, bitrate, framerate) => {
  const name = codecsOf(format.mime).find((codec) =>
    /^(avc1|vp8|vp9|vp09)/.test(codec),
  );
  if (!name) return null;
  const avc = name.startsWith('avc1');
  if (avc !== (container === 'mp4')) return null;
  let kind = 'vp9';
  if (avc) kind = 'avc';
  else if (name === 'vp8') kind = 'vp8';
  const codec = avc ? avcOf(frame) : ENCODERS[kind];
  const { width, height } = frame;
  const config = {
    codec,
    width,
    height,
    bitrate,
    framerate,
    latencyMode: avc ? 'realtime' : 'quality',
    bitrateMode: 'variable',
  };
  if (avc) config.avc = { format: 'avc' };
  const encodable = await supported(globalThis.VideoEncoder, config);
  if (!encodable) return null;
  const track = { kind: 'video', codec: kind, width, height };
  return { config, track, name: avc ? codec : kind };
};

const audioSetupOf = async (container, format, sampleRate, channels, rate) => {
  const listed = codecsOf(format.mime).find(
    (codec) => codec === 'opus' || codec.startsWith('mp4a'),
  );
  const names =
    container === 'webm' ? ['opus'] : [listed ?? 'opus', 'opus', 'mp4a.40.2'];
  for (const name of new Set(names)) {
    const opus = name === 'opus';
    const rateOf = sampleRate === 44100 && !opus ? 44100 : 48000;
    const config = {
      codec: name,
      sampleRate: rateOf,
      numberOfChannels: channels,
      bitrate: rate,
    };
    const encodable = await supported(globalThis.AudioEncoder, config);
    if (!encodable) continue;
    const codec = opus ? 'opus' : 'aac';
    const track = { kind: 'audio', codec, sampleRate: rateOf, channels };
    return { config, track, name, frame: opus ? rateOf / 50 : 1024 };
  }
  return null;
};

const framerateOf = (samples) => {
  const span = (samples.at(-1).time - samples[0].time) / 1000000;
  const rate = span > 0 ? (samples.length - 1) / span : 30;
  return Math.min(60, Math.max(1, Math.round(rate)));
};

const videoSpanOf = (samples, startUs, endUs) => {
  let first = Math.min(
    samples.length - 1,
    lowerBound(samples, (s) => s.dts >= startUs),
  );
  while (first > 0 && !(samples[first].key && samples[first].time <= startUs)) {
    first--;
  }
  const last = lowerBound(samples, (s) => s.dts >= endUs);
  return [first, Math.max(last, first + 1)];
};

const audioSpanOf = (samples, startUs, endUs) => {
  const first = lowerBound(
    samples,
    (s) => s.time >= startUs - AUDIO_PRE_ROLL_US,
  );
  const last = lowerBound(samples, (s) => s.time >= endUs);
  return [Math.max(0, first - 1), Math.min(samples.length, last + 1)];
};

const samplesOf = (samples, spans) => {
  const list = [];
  let cursor = 0;
  for (const [first, last] of spans) {
    const from = Math.max(first, cursor);
    for (let i = from; i < last; i++) {
      list.push({ sample: samples[i], jump: i === first && i > cursor });
    }
    cursor = Math.max(cursor, last);
  }
  return list;
};

const runsOf = (segments) => {
  const runs = [];
  for (const segment of segments) {
    const last = runs.at(-1);
    const joined =
      last?.part.index === segment.part.index &&
      segment.start >= last.segments.at(-1).end;
    if (joined) last.segments.push(segment);
    else runs.push({ part: segment.part, segments: [segment] });
  }
  return runs;
};

const mergeByOffset = (video, audio) => {
  const jobs = [];
  let i = 0;
  let j = 0;
  while (i < video.length || j < audio.length) {
    const takeVideo =
      j >= audio.length ||
      (i < video.length && video[i].sample.at <= audio[j].sample.at);
    if (takeVideo) jobs.push({ kind: 'video', ...video[i++] });
    else jobs.push({ kind: 'audio', ...audio[j++] });
  }
  return jobs;
};

const channelsOf = (planes, count) => {
  if (planes.length === count) return planes;
  if (count === 1) {
    const mono = new Float32Array(planes[0].length);
    for (const plane of planes) {
      for (let i = 0; i < mono.length; i++) mono[i] += plane[i] / planes.length;
    }
    return [mono];
  }
  return Array.from(
    { length: count },
    (_, i) => planes[Math.min(i, planes.length - 1)],
  );
};

const resamplerOf = (from, to) => {
  if (from === to) return (planes) => planes;
  const step = from / to;
  let position = 0;
  let last = null;
  return (planes) => {
    const size = planes[0].length;
    if (!size) return planes;
    const count = Math.max(0, Math.floor((size - 1 - position) / step) + 1);
    const output = planes.map((plane, channel) => {
      const result = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        const point = position + i * step;
        const index = Math.floor(point);
        const left = index < 0 ? last[channel] : plane[index];
        const right = plane[Math.min(index + 1, size - 1)];
        result[i] = left + (right - left) * (point - index);
      }
      return result;
    });
    position += count * step - size;
    last = planes.map((plane) => plane[size - 1]);
    return output;
  };
};

const audioSinkOf = (encoder, { sampleRate, channels }, size) => {
  const buffer = Array.from({ length: channels }, () => new Float32Array(size));
  let used = 0;
  let total = 0;
  const send = (count) => {
    const data = new Float32Array(count * channels);
    buffer.forEach((plane, c) => data.set(plane.subarray(0, count), c * count));
    const audio = new globalThis.AudioData({
      format: 'f32-planar',
      sampleRate,
      numberOfFrames: count,
      numberOfChannels: channels,
      timestamp: Math.round((total * 1000000) / sampleRate),
      data,
    });
    encoder.encode(audio);
    audio.close();
    total += count;
    used = 0;
  };
  const push = (planes, count) => {
    for (let at = 0; at < count;) {
      const step = Math.min(size - used, count - at);
      for (let c = 0; c < channels; c++) {
        buffer[c].set(planes[c].subarray(at, at + step), used);
      }
      used += step;
      at += step;
      if (used === size) send(size);
    }
  };
  const silence = (count) => {
    const empty = new Float32Array(Math.min(count, size));
    for (let left = count; left > 0; left -= empty.length) {
      const step = Math.min(left, empty.length);
      push(Array(channels).fill(empty), step);
    }
  };
  const end = () => {
    if (used) send(used);
  };
  return { push, silence, end };
};

const byteSinkOf = (write, fail, nudge) => {
  let parts = [];
  let size = 0;
  let pending = 0;
  let tail = Promise.resolve();
  let time = 0;
  const queue = (blob) => {
    const at = time;
    pending += blob.size;
    tail = tail.then(async () => {
      try {
        await write(blob, at);
      } catch (error) {
        fail(error);
      } finally {
        pending -= blob.size;
        nudge();
      }
    });
  };
  const send = (all = false) => {
    const blob = new Blob(parts);
    const whole = all ? blob.size : blob.size - (blob.size % TRANSFER_BYTES);
    for (let at = 0; at < whole; at += TRANSFER_BYTES) {
      queue(blob.slice(at, Math.min(whole, at + TRANSFER_BYTES)));
    }
    parts = whole < blob.size ? [blob.slice(whole)] : [];
    size = blob.size - whole;
  };
  return {
    get pending() {
      return pending;
    },
    push(bytes, ms) {
      parts.push(bytes);
      size += bytes.length;
      time = Math.max(time, ms);
      if (size >= TRANSFER_BYTES) send();
    },
    end() {
      send(true);
      return tail;
    },
    idle() {
      return tail;
    },
  };
};

const openInputs = async (segments, source, signal) => {
  const inputs = new Map();
  for (const { part } of segments) {
    if (inputs.has(part.index)) continue;
    const file = await source(part, signal, true);
    if (typeof file?.slice !== 'function') {
      throw new DemuxError('The video bytes are unavailable.');
    }
    const media = await demuxFile(file, signal);
    inputs.set(part.index, { ...media, read: blockReaderOf(file, signal) });
  }
  return inputs;
};

const planOf = async (options) => {
  const { parts, timeline, source, format, signal } = options;
  const hasCodecs = ['VideoDecoder', 'VideoEncoder', 'AudioDecoder']
    .concat('AudioEncoder', 'AudioData', 'VideoFrame', 'OffscreenCanvas')
    .every((name) => typeof globalThis[name] === 'function');
  if (!hasCodecs) return null;
  const edit = editOptionsOf(options);
  const audioOnly = edit.output === 'audio';
  const segments = segmentsOf(parts, timeline.kept, edit.speed);
  const hasAudio =
    edit.output !== 'mute' && segments.some(({ part }) => part.audio);
  if (hasAudio && edit.speed !== 1) return null;
  if (audioOnly && !hasAudio) return null;
  const frame = outputFrameOf(segments[0].part, edit);
  const encoding = encodingOf(frame, timeline.duration, edit, hasAudio);
  if (encoding.error) throw new Error(encoding.error);
  const inputs = await openInputs(segments, source, signal);
  const used = segments.map(({ part }) => inputs.get(part.index));
  const { VideoDecoder, AudioDecoder } = globalThis;
  const decodable = async (input) => {
    if (!audioOnly) {
      const pictures = await supported(VideoDecoder, input.video.config);
      if (!pictures) return false;
    }
    if (!hasAudio || !input.audio) return true;
    return supported(AudioDecoder, input.audio.config);
  };
  for (const input of new Set(used)) {
    const ready = await decodable(input);
    if (!ready) return null;
  }
  const container = format.extension === 'webm' ? 'webm' : 'mp4';
  const firstVideo = used[0].video;
  const video = audioOnly
    ? null
    : await videoSetupOf(
        container,
        format,
        frame,
        encoding.videoRate,
        framerateOf(firstVideo.samples),
      );
  if (!audioOnly && !video) return null;
  const sourceAudio = used.find((input) => input.audio)?.audio.config;
  const audio = hasAudio
    ? await audioSetupOf(
        container,
        format,
        sourceAudio?.sampleRate,
        Math.min(2, sourceAudio?.numberOfChannels || 1),
        encoding.audioRate,
      )
    : null;
  if (hasAudio && !audio) return null;
  const kind = video ? 'video' : 'audio';
  const names = [video?.name, audio?.name].filter(Boolean).join(',');
  const mime = `${kind}/${container};codecs=${names}`;
  return {
    edit,
    segments,
    inputs,
    frame,
    video,
    audio,
    container,
    mime,
    encoding,
  };
};

const runPlan = async (plan, options) => {
  const { timeline, signal, write } = options;
  const { edit, segments, inputs, frame, video, audio, container } = plan;
  const { width, height } = frame;
  const { VideoEncoder, AudioEncoder, VideoDecoder, AudioDecoder } = globalThis;
  const { EncodedVideoChunk, EncodedAudioChunk } = globalThis;
  const tracks = [video?.track, audio?.track].filter(Boolean);
  let failure = null;
  let wake = null;
  const nudge = () => {
    const resolve = wake;
    wake = null;
    resolve?.();
  };
  const fail = (error) => {
    failure ??= error;
    nudge();
  };
  const codecFail = (message) => (error) =>
    fail(new CodecError(`${message}: ${error?.message ?? error}`));
  const onAbort = () => fail(signal.reason);
  signal.addEventListener('abort', onAbort, { once: true });
  const bytes = byteSinkOf(write, fail, nudge);
  let lastMs = 0;
  const muxer = createMuxer(container, tracks, timeline.duration, (chunk) =>
    bytes.push(chunk, lastMs),
  );
  const pushChunk = (kind) => (chunk, meta) => {
    lastMs = Math.max(lastMs, Math.round(chunk.timestamp / 1000));
    try {
      muxer.push(kind, chunk, meta);
    } catch (error) {
      fail(error);
    }
  };
  const videoEncoder = video
    ? new VideoEncoder({
        output: pushChunk('video'),
        error: codecFail('The video encoder failed'),
      })
    : null;
  const audioEncoder = audio
    ? new AudioEncoder({
        output: pushChunk('audio'),
        error: codecFail('The audio encoder failed'),
      })
    : null;
  videoEncoder?.configure(video.config);
  audioEncoder?.configure(audio.config);
  const encoders = [videoEncoder, audioEncoder];
  const sink = audio
    ? audioSinkOf(audioEncoder, audio.track, audio.frame)
    : null;
  const canvas = video ? new OffscreenCanvas(width, height) : null;
  const context = canvas?.getContext('2d');
  if (video && !context) throw new CodecError('No 2D canvas is available.');
  const identity =
    !edit.mirror &&
    !edit.rotation &&
    !edit.cropLeft &&
    !edit.cropRight &&
    !edit.cropTop &&
    !edit.cropBottom;
  let poster = null;
  let lastKey = -Infinity;
  let lastOut = -1;
  const encodeFrame = (source, timestamp) => {
    if (timestamp <= lastOut) return;
    lastOut = timestamp;
    if (!poster) {
      const image = document.createElement('canvas');
      const factor = Math.min(1, POSTER_SIZE / Math.max(width, height));
      image.width = Math.max(1, Math.round(width * factor));
      image.height = Math.max(1, Math.round(height * factor));
      drawVideoFrame(image.getContext('2d'), source, edit);
      poster = posterOf(image);
      poster.catch(() => {});
    }
    const direct =
      identity &&
      source.displayWidth === width &&
      source.displayHeight === height;
    if (!direct) drawVideoFrame(context, source, edit);
    const output = new VideoFrame(direct ? source : canvas, { timestamp });
    const keyFrame = timestamp - lastKey >= KEY_FRAME_US;
    if (keyFrame) lastKey = timestamp;
    try {
      videoEncoder.encode(output, { keyFrame });
    } finally {
      output.close();
    }
    options.progress?.(Math.floor(timestamp / 1000), timeline.duration);
  };
  let onVideo = (frame) => frame.close();
  let onAudio = (data) => data.close();
  const decoders = new Map();
  const decodersOf = (input) => {
    let pair = decoders.get(input);
    if (pair) return pair;
    const videoDecoder = video
      ? new VideoDecoder({
          output: (frame) => onVideo(frame),
          error: codecFail('The video decoder failed'),
        })
      : null;
    videoDecoder?.configure(input.video.config);
    const audioDecoder =
      audio && input.audio
        ? new AudioDecoder({
            output: (data) => onAudio(data),
            error: codecFail('The audio decoder failed'),
          })
        : null;
    audioDecoder?.configure(input.audio?.config);
    pair = { videoDecoder, audioDecoder };
    decoders.set(input, pair);
    for (const codec of [videoDecoder, audioDecoder]) {
      codec?.addEventListener('dequeue', nudge);
    }
    return pair;
  };
  for (const codec of encoders) codec?.addEventListener('dequeue', nudge);
  const sleep = () =>
    new Promise((resolve) => {
      wake = resolve;
      setTimeout(nudge, WAKE_MS);
    });
  const until = async (ready) => {
    while (!ready()) {
      if (failure) throw failure;
      await sleep();
    }
    if (failure) throw failure;
  };
  const settle = async (promise) => {
    try {
      await promise;
    } catch (error) {
      fail(failure ? error : new CodecError(error.message));
    }
    if (failure) throw failure;
  };
  const windowOf = (segment) => {
    const speed = segment.speed ?? 1;
    const outMs = segment.output + (segment.end - segment.start) / speed;
    const rate = audio?.track.sampleRate ?? 0;
    const samplesAt = (ms) => Math.round((ms * rate) / 1000);
    return {
      speed,
      outMs,
      startUs: segment.start * 1000,
      endUs: segment.end * 1000,
      outUs: Math.round(segment.output * 1000),
      need: samplesAt(outMs) - samplesAt(segment.output),
      first: true,
      held: null,
      produced: 0,
      started: false,
      resample: null,
    };
  };
  const emit = (win, source, time) => {
    const offset = win.first ? 0 : Math.round((time - win.startUs) / win.speed);
    win.first = false;
    encodeFrame(source, win.outUs + offset);
  };
  const release = (win) => {
    const { held } = win;
    if (!held) return;
    win.held = null;
    try {
      emit(win, held, win.startUs);
    } finally {
      held.close();
    }
  };
  const fill = (win) => {
    if (win.produced < win.need) sink.silence(win.need - win.produced);
    win.produced = win.need;
  };
  const slicePlanes = (planes, from) =>
    planes.map((plane) => plane.subarray(from));
  const planesOf = (data) =>
    Array.from({ length: data.numberOfChannels }, (_, i) => {
      const plane = new Float32Array(data.numberOfFrames);
      data.copyTo(plane, { planeIndex: i, format: 'f32-planar' });
      return plane;
    });
  const sliver = video ? 250000 / video.config.framerate : 0;
  const videoHandler = (windows) => {
    let index = 0;
    return (frame) => {
      let kept = false;
      try {
        if (failure) return;
        const time = frame.timestamp;
        const ends = (win) =>
          time >= win.endUs ||
          (!win.first && (win.endUs - time) / win.speed < sliver);
        while (index < windows.length && ends(windows[index])) {
          release(windows[index++]);
        }
        const win = windows[index];
        if (!win) return;
        if (time <= win.startUs) {
          win.held?.close();
          win.held = frame;
          kept = true;
          return;
        }
        if ((time - win.startUs) / win.speed < sliver) {
          win.held?.close();
          win.held = null;
        }
        release(win);
        emit(win, frame, time);
      } catch (error) {
        fail(error);
      } finally {
        if (!kept) frame.close();
      }
    };
  };
  const audioHandler = (windows) => {
    let index = 0;
    return (data) => {
      try {
        if (failure) return;
        const { numberOfFrames: count, sampleRate: rate, timestamp } = data;
        const planes = planesOf(data);
        let from = 0;
        while (index < windows.length) {
          const win = windows[index];
          if (win.produced >= win.need) {
            index++;
            continue;
          }
          if (!win.started) {
            const offset = Math.round(((win.startUs - timestamp) * rate) / 1e6);
            if (offset >= count) break;
            win.started = true;
            win.resample = resamplerOf(rate, audio.track.sampleRate);
            if (offset < from) {
              const gap = ((from - offset) * audio.track.sampleRate) / rate;
              const pad = Math.min(win.need, Math.round(gap));
              sink.silence(pad);
              win.produced += pad;
            }
            from = Math.max(from, offset);
          } else if (from === 0 && timestamp >= win.endUs) {
            fill(win);
            index++;
            continue;
          }
          const part = slicePlanes(planes, from);
          const output = win.resample(channelsOf(part, audio.track.channels));
          const take = Math.min(output[0].length, win.need - win.produced);
          sink.push(output, take);
          win.produced += take;
          if (win.produced < win.need) break;
          index++;
          from = 0;
        }
      } catch (error) {
        fail(error);
      } finally {
        data.close();
      }
    };
  };
  const runPart = async ({ part, segments: list }) => {
    const input = inputs.get(part.index);
    const { videoDecoder, audioDecoder } = decodersOf(input);
    const windows = list.map(windowOf);
    onVideo = videoHandler(windows);
    onAudio = audioHandler(windows);
    const spans = (spanOf, samples) =>
      samplesOf(
        samples,
        windows.map((win) => spanOf(samples, win.startUs, win.endUs)),
      );
    const videoSamples = video ? spans(videoSpanOf, input.video.samples) : [];
    const audioSamples = audioDecoder
      ? spans(audioSpanOf, input.audio.samples)
      : [];
    const ready = () =>
      (videoDecoder?.decodeQueueSize ?? 0) < MAX_VIDEO_QUEUE &&
      (videoEncoder?.encodeQueueSize ?? 0) < MAX_VIDEO_QUEUE &&
      (audioDecoder?.decodeQueueSize ?? 0) < MAX_AUDIO_QUEUE &&
      (audioEncoder?.encodeQueueSize ?? 0) < MAX_AUDIO_QUEUE &&
      bytes.pending < MAX_PENDING_BYTES;
    const jobs = mergeByOffset(videoSamples, audioSamples);
    for (const { kind, sample, jump } of jobs) {
      await until(ready);
      if (kind === 'audio' && jump) await settle(audioDecoder.flush());
      const data = await input.read(sample.at, sample.size);
      if (failure) throw failure;
      const { time: timestamp } = sample;
      try {
        if (kind === 'video') {
          const type = sample.key ? 'key' : 'delta';
          videoDecoder.decode(new EncodedVideoChunk({ type, timestamp, data }));
        } else {
          const chunk = new EncodedAudioChunk({ type: 'key', timestamp, data });
          audioDecoder.decode(chunk);
        }
      } catch (error) {
        throw new CodecError(error.message);
      }
    }
    await settle(
      Promise.all([
        videoSamples.length && videoDecoder.flush(),
        audioSamples.length && audioDecoder.flush(),
      ]),
    );
    for (const win of windows) {
      release(win);
      if (sink) fill(win);
    }
    if (!video) {
      const ms = Math.floor(windows.at(-1).outMs);
      options.progress?.(ms, timeline.duration);
    }
  };
  try {
    for (const run of runsOf(segments)) {
      if (failure) throw failure;
      await runPart(run);
    }
    sink?.end();
    await settle(Promise.all(encoders.map((codec) => codec?.flush())));
    muxer.finish();
    await bytes.end();
    if (failure) throw failure;
    return { poster: poster ? await poster : null, mime: plan.mime };
  } finally {
    signal.removeEventListener('abort', onAbort);
    onVideo = (frame) => frame.close();
    onAudio = (data) => data.close();
    for (const { videoDecoder, audioDecoder } of decoders.values()) {
      for (const codec of [videoDecoder, audioDecoder]) {
        if (codec && codec.state !== 'closed') codec.close();
      }
    }
    for (const codec of encoders) {
      if (codec && codec.state !== 'closed') codec.close();
    }
    await bytes.idle();
  }
};

const codecEdit = async (options) => {
  options.signal.throwIfAborted();
  const plan = await planOf(options).catch((error) => {
    options.signal.throwIfAborted();
    if (error instanceof DemuxError) return null;
    throw error;
  });
  if (!plan) return null;
  return runPlan(plan, options);
};

const canRetry = (error) =>
  error instanceof CodecError || error instanceof DemuxError;

export { codecEdit, canRetry };
