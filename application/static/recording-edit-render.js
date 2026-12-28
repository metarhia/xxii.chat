import { FORMATS, formatOf, optionsOf, ChunkQueue } from './recorder.js';
import {
  PartPlayer,
  playUntil,
  dropHeldSound,
} from './recording-edit-media.js';
import { segmentsOf } from './recording-edit-logic.js';
import { DemuxError, demuxFile } from './recording-edit-demux.js';
import { gateOf } from './recording-sound-cut.js';
import { fillSound } from './recording-sound-fill.js';
import { editOptionsOf, outputFrameOf } from './video-edit-options.js';
import { drawVideoFrame, encodingOf } from './video-edit-options.js';
import { delay } from './metautil.js';
import { textError } from './coded-error.js';

const CHUNK_MS = 1000;
const WARM_CHUNKS = 5;
const WARM_CHUNK_MS = 200;
const WARM_FRAMES = 150;
const WARM_STEP_MS = 33;
const WARM_STOP_MS = 1000;
const SOUND_UNIT = 1000;
const STRETCH_S = 0.03;
const POSTER_SIDE = 480;
const MAX_QUEUED_BYTES = 64 * 1024 * 1024;
const AUDIO_FORMATS = [
  { mime: 'audio/webm;codecs=opus', extension: 'webm' },
  { mime: 'audio/mp4;codecs=mp4a.40.2', extension: 'm4a' },
];

const videoOnly = (format) => ({
  ...format,
  mime: format.mime.split(',')[0],
});

const editFormatOf = (audio, formats = FORMATS, output = 'video') => {
  if (typeof globalThis.MediaRecorder !== 'function') return null;
  let choices = audio ? formats : formats.map(videoOnly);
  if (output === 'audio') choices = audio ? AUDIO_FORMATS : [];
  return formatOf(
    (mime) => globalThis.MediaRecorder.isTypeSupported(mime),
    choices,
  );
};

const sameFormatOf = (audio, extension) =>
  editFormatOf(
    audio,
    FORMATS.filter((format) => format.extension === extension),
  );

const posterOf = (canvas) =>
  new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(textError('recording.error.poster'));
        }
      },
      'image/jpeg',
      0.8,
    );
  });

const videoPoster = async (video, width, height) => {
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, POSTER_SIDE / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d');
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  return posterOf(canvas);
};

const soundOf = async (part, source, signal) => {
  if (!part.audio) return null;
  try {
    const file = await source(part, signal, true);
    if (typeof file?.slice !== 'function') return null;
    const { audio } = await demuxFile(file, signal);
    return audio?.sound ?? null;
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof DemuxError) return null;
    throw error;
  }
};

const warmEncoder = async (canvas, stream, options, signal) => {
  const recorder = new globalThis.MediaRecorder(stream, {
    ...options,
    videoKeyFrameIntervalDuration: WARM_CHUNK_MS,
  });
  const stopped = new Promise((resolve) => {
    recorder.addEventListener('stop', resolve, { once: true });
  });
  let chunks = 0;
  recorder.addEventListener('dataavailable', ({ data }) => {
    if (data.size > 0) chunks++;
  });
  const context = canvas.getContext('2d');
  const [track] = stream.getVideoTracks();
  recorder.start(WARM_CHUNK_MS);
  try {
    for (let i = 0; i < WARM_FRAMES; i++) {
      if (chunks >= WARM_CHUNKS) break;
      context.fillStyle = i % 2 ? '#000' : '#fff';
      context.fillRect(0, 0, 1, 1);
      track.requestFrame();
      await delay(WARM_STEP_MS, signal);
    }
  } finally {
    if (recorder.state !== 'inactive') recorder.stop();
  }
  await Promise.race([stopped, delay(WARM_STOP_MS, signal)]);
};

const recordSegment = async (segment, media, onTime, signal) => {
  const { player, context, track, gain, audio, recorder, edit } = media;
  const { filled } = media;
  const sound = media.sounds.get(segment.part.index);
  const { part, start, end, output, speed = 1 } = segment;
  await player.seek(part, start, signal);
  const video = player.video;
  video.playbackRate = speed;
  let frame = null;
  const draw = () => {
    track.requestFrame();
    drawVideoFrame(context, video, edit);
  };
  const next = (now, { mediaTime }) => {
    if (mediaTime >= end / 1000) return;
    draw();
    frame = video.requestVideoFrameCallback(next);
  };
  const isFirst = recorder.state === 'inactive';
  const onStart = () => {
    if (isFirst) {
      recorder.start(CHUNK_MS);
      filled?.start();
    } else {
      recorder.resume();
    }
    if (track) {
      draw();
      frame = video.requestVideoFrameCallback(next);
    }
    if (audio) {
      const isLast = end >= part.duration;
      const gate = gateOf(sound, { start, end, isLast }, SOUND_UNIT);
      const now = audio.currentTime;
      const margin = speed === 1 || isLast ? 0 : STRETCH_S;
      const after = (time) =>
        now + Math.max(0, time / 1000 - video.currentTime) / speed;
      if (gate.close > gate.open) {
        gain.gain.setValueAtTime(1, after(gate.open));
        gain.gain.setValueAtTime(0, Math.max(now, after(gate.close) - margin));
      }
    }
  };
  try {
    if (!isFirst) await filled?.settle(signal);
    await playUntil(video, end, signal, onStart, (time) => {
      onTime(output + Math.max(0, time - start) / speed);
    });
    await filled?.settle(signal);
  } finally {
    if (frame !== null) video.cancelVideoFrameCallback(frame);
    if (audio) {
      gain.gain.cancelScheduledValues(audio.currentTime);
      gain.gain.setValueAtTime(0, audio.currentTime);
    }
    if (recorder.state === 'recording') recorder.pause();
  }
};

const renderEdit = async (options) => {
  const { parts, timeline, source, format, signal, write } = options;
  const abort = new AbortController();
  const active = AbortSignal.any([signal, abort.signal]);
  active.throwIfAborted();
  const video = document.createElement('video');
  video.playsInline = true;
  video.preload = 'auto';
  const player = new PartPlayer(video, source);
  const canvas = document.createElement('canvas');
  const edit = editOptionsOf(options);
  const audioOnly = edit.output === 'audio';
  const segments = segmentsOf(parts, timeline.kept, edit.speed);
  const frame = outputFrameOf(segments[0].part, edit);
  const { width, height } = frame;
  const hasAudio =
    edit.output !== 'mute' && segments.some(({ part }) => part.audio);
  const encoding = encodingOf(frame, timeline.duration, edit, hasAudio);
  if (encoding.error) throw textError(encoding.error);
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (
    !audioOnly &&
    (!context || !canvas.captureStream || !video.requestVideoFrameCallback)
  ) {
    throw textError('recording.error.cannotRender');
  }
  const stream = audioOnly ? new MediaStream() : canvas.captureStream(0);
  const [track] = stream.getVideoTracks();
  let recorder = null;
  let audio = null;
  let gain = null;
  let filled = null;
  let time = 0;
  let pending = 0;
  let written = 0;
  const onTime = (current) => {
    time = current;
    options.progress?.(Math.floor(current), timeline.duration);
  };
  const queue = new ChunkQueue(
    async (chunk, duration) => {
      active.throwIfAborted();
      const length = chunk.size;
      written += length;
      if (encoding.maxBytes && written > encoding.maxBytes) {
        throw textError('recording.error.editTooLarge');
      }
      await write(chunk, duration);
      pending -= length;
    },
    (error) => abort.abort(error),
  );
  const visible = () => {
    if (document.hidden) {
      abort.abort(textError('recording.error.tabHidden'));
    }
  };
  document.addEventListener('visibilitychange', visible, { signal: active });
  try {
    visible();
    active.throwIfAborted();
    if (!audioOnly && !track?.requestFrame) {
      throw textError('recording.error.cannotCapture');
    }
    if (hasAudio) {
      audio = new globalThis.AudioContext();
      const destination = audio.createMediaStreamDestination();
      gain = audio.createGain();
      gain.gain.value = 0;
      audio.createMediaElementSource(video).connect(gain).connect(destination);
      const [track] = destination.stream.getAudioTracks();
      filled = fillSound(track, (error) => abort.abort(error));
      stream.addTrack(filled.track);
      await audio.resume();
    } else {
      video.muted = true;
    }
    const encoderOptions = audioOnly
      ? { mimeType: format.mime }
      : optionsOf(format, { bitsPerSecond: encoding.videoRate });
    if (hasAudio) encoderOptions.audioBitsPerSecond = encoding.audioRate;
    recorder = new globalThis.MediaRecorder(stream, encoderOptions);
    recorder.addEventListener('error', (event) => {
      abort.abort(event.error ?? textError('recording.error.encoderFailed'));
    });
    recorder.addEventListener('dataavailable', ({ data }) => {
      if (active.aborted || !data.size) return;
      pending += data.size;
      if (pending > MAX_QUEUED_BYTES) {
        abort.abort(textError('recording.error.storageSlow'));
        return;
      }
      queue.push(data, Math.round(time));
    });
    let poster = null;
    const sounds = new Map();
    for (const { part } of hasAudio ? segments : []) {
      if (sounds.has(part.index)) continue;
      sounds.set(part.index, await soundOf(part, source, active));
    }
    if (!audioOnly) {
      await player.seek(segments[0].part, segments[0].start, active);
      drawVideoFrame(context, video, edit);
      poster = await posterOf(canvas);
      filled?.start();
      await warmEncoder(canvas, stream, encoderOptions, active);
      await filled?.finish(performance.now());
      filled?.forget();
      drawVideoFrame(context, video, edit);
    }
    const output = { context, track, recorder, audio, gain, filled };
    const media = { player, sounds, edit, ...output };
    for (const [i, segment] of segments.entries()) {
      if (audio && i > 0) await dropHeldSound(video, audio, active);
      await recordSegment(segment, media, onTime, active);
    }
    onTime(timeline.duration);
    const stopped = new Promise((resolve) => {
      recorder.addEventListener('stop', resolve, { once: true });
    });
    recorder.stop();
    await stopped;
    await queue.drain();
    active.throwIfAborted();
    return { poster, mime: recorder.mimeType || format.mime };
  } finally {
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    player.clear();
    filled?.stop();
    for (const track of stream.getTracks()) track.stop();
    await audio?.close().catch(() => {});
    await queue.drain();
    abort.abort();
  }
};

export { editFormatOf, sameFormatOf, renderEdit, posterOf, videoPoster };
