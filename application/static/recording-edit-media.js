import { textError } from './coded-error.js';
import { t } from './locale.js';
import { delay } from './metautil.js';
import { releaseMedia } from './view.js';

const MEDIA_TIMEOUT = 12000;

const CHECK_MS = 5;
const HELD_S = 0.1;

const waitForMedia = (video, type, signal, action) => {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const listeners = new AbortController();
    const options = { once: true, signal: listeners.signal };
    let timer = null;
    const finish = (error) => {
      clearTimeout(timer);
      listeners.abort();
      if (error) reject(error);
      else resolve();
    };
    timer = setTimeout(
      () => finish(textError('recording.error.mediaTimeout')),
      MEDIA_TIMEOUT,
    );
    video.addEventListener(type, () => finish(), options);
    video.addEventListener(
      'error',
      () => {
        finish(textError('recording.error.mediaDecode'));
      },
      options,
    );
    signal.addEventListener('abort', () => finish(signal.reason), options);
    try {
      action()?.catch(finish);
    } catch (error) {
      finish(error);
    }
  });
};

class PartPlayer {
  constructor(video, source) {
    this.video = video;
    this.source = source;
    this.part = null;
    this.url = '';
  }

  async open(part, signal) {
    if (
      this.part &&
      (this.part.key ?? this.part.index) === (part.key ?? part.index)
    ) {
      return;
    }
    const source = await this.source(part, signal);
    signal.throwIfAborted();
    const video = this.video;
    this.clear();
    const url =
      typeof source === 'string' ? source : URL.createObjectURL(source);
    if (typeof source !== 'string') this.url = url;
    try {
      await waitForMedia(video, 'loadeddata', signal, () => {
        video.src = url;
      });
      this.part = part;
    } catch (error) {
      this.clear();
      throw error;
    }
  }

  async seek(part, time, signal) {
    await this.open(part, signal);
    signal.throwIfAborted();
    const video = this.video;
    video.pause();
    const target = Math.min(time / 1000, video.duration);
    if (target === video.currentTime && !video.seeking) return;
    await waitForMedia(video, 'seeked', signal, () => {
      video.currentTime = target;
    });
  }

  clear() {
    const video = this.video;
    releaseMedia(video);
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = '';
    this.part = null;
  }
}

const playUntil = async (video, end, signal, onStart, onTime) => {
  signal.throwIfAborted();
  const listeners = new AbortController();
  const options = { once: true, signal: listeners.signal };
  try {
    const pause = () => video.pause();
    signal.addEventListener('abort', pause, options);
    await waitForMedia(video, 'playing', signal, () => video.play());
    signal.throwIfAborted();
    onStart?.();
    await new Promise((resolve, reject) => {
      let last = video.currentTime;
      let advancedAt = performance.now();
      let timer = null;
      const finish = (error) => {
        clearInterval(timer);
        if (error) reject(error);
        else resolve();
      };
      const check = () => {
        if (video.currentTime !== last) {
          last = video.currentTime;
          advancedAt = performance.now();
        }
        const time = last * 1000;
        onTime?.(Math.min(end, time));
        if (time >= end || video.ended) return void finish();
        if (performance.now() - advancedAt > MEDIA_TIMEOUT) {
          finish(textError('recording.error.mediaStall'));
        }
      };
      timer = setInterval(check, CHECK_MS);
      video.addEventListener('ended', check, options);
      video.addEventListener(
        'error',
        () => {
          finish(textError('recording.error.mediaPlay'));
        },
        options,
      );
      signal.addEventListener('abort', () => finish(signal.reason), options);
      check();
    });
  } catch (error) {
    signal.throwIfAborted();
    throw error;
  } finally {
    listeners.abort();
    video.pause();
  }
};

const dropHeldSound = async (video, audio, signal) => {
  video.muted = true;
  try {
    await waitForMedia(video, 'playing', signal, () => video.play());
    const until = audio.currentTime + HELD_S;
    const deadline = performance.now() + MEDIA_TIMEOUT;
    while (audio.currentTime < until) {
      if (performance.now() > deadline) {
        throw textError('recording.error.mediaStall');
      }
      await delay(CHECK_MS, signal);
    }
  } finally {
    video.pause();
    video.muted = false;
  }
};

const readPart = async (player, part, signal, allowAudio = false) => {
  await player.open(part, signal);
  const video = player.video;
  const { videoWidth: width, videoHeight: height } = video;
  const duration = Math.round(video.duration * 1000);
  if (
    (!allowAudio && (!width || !height)) ||
    !Number.isSafeInteger(duration) ||
    duration <= 0
  ) {
    throw textError('recording.error.noDuration', {
      name: part.name || t('chat.video'),
    });
  }
  const stream = video.captureStream?.() ?? video.mozCaptureStream?.();
  const noStream = Boolean(stream) && stream.getAudioTracks().length === 0;
  for (const track of stream?.getTracks() ?? []) track.stop();
  const noList = Boolean(video.audioTracks) && video.audioTracks.length === 0;
  const noMozilla = video.mozHasAudio === false;
  const audio = !(noStream && noList && noMozilla);
  return { ...part, duration, width, height, audio };
};

export { PartPlayer, playUntil, dropHeldSound, readPart };
