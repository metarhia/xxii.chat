import { Emitter, delay } from './metautil.js';
import { createMeta, POSTER_MS } from './recording-files.js';
import { recordingApi, recordingConnection } from './recording-client.js';
import { sendBlob } from './files.js';
import { isTransition, ownerRequest } from './storage-owner.js';
import { durationSlotOf } from './recording-webm.js';
import { fillSound } from './recording-sound-fill.js';
import { STILL_MS } from './steady-sound.js';
import { codedError } from './coded-error.js';

const TRANSFER_BYTES = 16 * 1024 * 1024;
const TIMESLICE_MS = 1000;
const AUDIO_BITS = 128000;
const KEY_FRAME_MS = 2000;
const POSTER_TYPE = 'image/jpeg';
const POSTER_QUALITY = 0.8;
const WRITE_RETRIES = 4;
const RETRY_MS = 500;
const ALIVE_MS = 1000;

const FORMATS = [
  { mime: 'video/mp4;codecs=avc1.640028,mp4a.40.2', extension: 'mp4' },
  { mime: 'video/mp4;codecs=avc1.640028,opus', extension: 'mp4' },
  { mime: 'video/webm;codecs=vp9,opus', extension: 'webm' },
  { mime: 'video/webm;codecs=vp8,opus', extension: 'webm' },
];

const formatOf = (isSupported, formats = FORMATS) => {
  for (const format of formats) {
    if (isSupported(format.mime)) return format;
  }
  return null;
};

const optionsOf = (format, quality) => ({
  mimeType: format.mime,
  videoBitsPerSecond: quality.bitsPerSecond,
  audioBitsPerSecond: AUDIO_BITS,
  videoKeyFrameIntervalDuration: KEY_FRAME_MS,
});

const ignore = () => undefined;

const unlisten = ({ recorder, onData, onError }) => {
  recorder.removeEventListener('dataavailable', onData);
  recorder.removeEventListener('error', onError);
};

const drainPart = async (part) => {
  const { recorder, queue } = part;
  const isActive = recorder.state !== 'inactive';
  const stopped = new Promise((resolve) => {
    if (!isActive) return void resolve();
    recorder.addEventListener('stop', resolve, { once: true });
  });
  try {
    if (isActive) recorder.stop();
    await stopped;
  } finally {
    unlisten(part);
  }
  await queue.drain();
};

class ChunkQueue {
  #tail = null;
  #send = null;
  #onError = null;

  constructor(send, onError) {
    this.#send = send;
    this.#onError = onError;
    this.#tail = Promise.resolve();
    this.error = null;
  }

  push(blob, duration) {
    const run = async () => {
      if (this.error) return;
      try {
        await this.#send(blob, duration);
      } catch (error) {
        this.error = error;
        this.#onError(error);
      }
    };
    this.#tail = this.#tail.then(run);
  }

  drain() {
    return this.#tail;
  }
}

class RecordingWriter {
  #stopped = false;
  #replaced = false;
  #drafts = new Map();

  async open(recording, meta) {
    const reply = await this.#request('open', { recording, meta });
    if (reply?.draft) {
      const isHead = meta?.extension === 'webm' && meta.imported !== true;
      this.#drafts.set(recording, { isHead });
    }
    return reply;
  }

  async write(recording, chunk, duration, report = null) {
    const target = this.#drafts.get(recording);
    const data = chunk instanceof Blob ? chunk : new Blob([chunk]);
    let size = 0;
    for (let offset = 0; offset < data.size; offset += TRANSFER_BYTES) {
      const part = data.slice(offset, offset + TRANSFER_BYTES);
      const reply = target
        ? await this.#place(recording, target, part, duration, report)
        : await this.#stream(
            'write',
            { recording, duration },
            part,
            report
              ? {
                  signal: report.signal,
                  onBytes: (count) => report.onBytes?.(offset + count),
                }
              : null,
          );
      size = reply.size;
      if (target) report?.onBytes?.(offset + part.size);
    }
    return size;
  }

  async #place(recording, target, part, duration, report) {
    this.#checkRunning();
    const signal = report?.signal ?? null;
    signal?.throwIfAborted();
    let data = part;
    let slot;
    if (target.isHead) {
      target.isHead = false;
      const head = durationSlotOf(new Uint8Array(await part.arrayBuffer()));
      if (head) {
        data = new Blob([head.bytes]);
        slot = { offset: head.offset, scale: head.scale };
      }
    }
    const args = { recording, size: data.size, duration, slot };
    const { offset } = await this.#request('stage', args);
    const { length } = await this.#store(recording, offset, data, signal);
    return { size: length };
  }

  async #store(recording, offset, data, signal) {
    for (let attempt = 0; ; attempt++) {
      this.#checkRunning();
      const input = { recording, offset, data, overwrite: attempt > 0 };
      try {
        return await ownerRequest('recording/write', input, { signal });
      } catch (error) {
        if (!isTransition(error) || attempt >= WRITE_RETRIES) throw error;
        this.#replaced = true;
        if (attempt > 0) await delay(RETRY_MS * attempt, signal);
      }
    }
  }

  pause(recording) {
    return this.#request('pause', { recording });
  }

  resume(recording) {
    return this.#request('resume', { recording });
  }

  repair() {
    return this.#request('repair', {});
  }

  poster(recording, bytes, report = null) {
    return this.#stream(
      'poster',
      { recording },
      bytes instanceof Blob ? bytes : new Blob([bytes]),
      report,
    );
  }

  close(recording, duration, people, mime) {
    const args = { recording, duration, people, mime };
    return this.#end('close', args);
  }

  abort(recording, duration) {
    return this.#end('abort', { recording, duration });
  }

  discardEdit(recording) {
    this.#forget(recording);
    return this.#request('discardEdit', { recording });
  }

  finishEdit(recording, duration) {
    return this.#request('finishEdit', { recording, duration });
  }

  stop() {
    this.#stopped = true;
  }

  #checkRunning() {
    if (!this.#stopped) return;
    throw codedError(
      'recording.error.writerStopped',
      'The recording writer is stopped',
    );
  }

  #forget(recording) {
    this.#drafts.delete(recording);
  }

  async #end(method, args) {
    this.#forget(args.recording);
    try {
      const reply = await this.#request(method, args);
      return reply.meta;
    } catch (error) {
      if (this.#replaced) await this.repair().catch(ignore);
      throw error;
    }
  }

  async #request(method, args) {
    this.#checkRunning();
    return recordingApi()[method](args);
  }

  async #stream(method, args, blob, report = null) {
    this.#checkRunning();
    const call = recordingApi()[method];
    const options = {
      quiet: true,
      signal: report?.signal ?? null,
      onBytes: report?.onBytes ?? null,
    };
    return sendBlob(
      recordingConnection(),
      blob,
      (id) => call({ ...args, id }, { streams: [id] }),
      options,
    );
  }
}

class Recorder extends Emitter {
  #compositor = null;
  #mixer = null;
  #writer = null;
  #quality = null;
  #formats = null;
  #Recording = null;
  #streamOf = null;
  #now = null;
  #part = null;
  #sound = null;
  #meta = null;
  #stopping = null;
  #turn = Promise.resolve();
  #posterTimer = 0;
  #poster = null;
  #accrued = 0;
  #since = null;
  #storedMs = 0;
  #aliveAt = 0;
  #aliveTimer = 0;
  #isCut = false;

  constructor(options) {
    super();
    const { compositor, mixer, writer, quality } = options;
    this.#compositor = compositor;
    this.#mixer = mixer;
    this.#writer = writer;
    this.#quality = quality;
    this.#formats = options.formats ?? FORMATS;
    this.#Recording = options.Recording ?? null;
    this.#streamOf = options.streamOf ?? ((tracks) => new MediaStream(tracks));
    this.#now = options.now ?? (() => performance.now());
    this.state = 'idle';
    this.format = null;
    this.id = '';
    this.size = 0;
    this.error = null;
  }

  get activeMs() {
    const isRunning = this.#since !== null;
    return this.#accrued + (isRunning ? this.#now() - this.#since : 0);
  }

  get lostSound() {
    return this.#sound?.lost ?? 0;
  }

  get hasSound() {
    return this.#sound?.hasSound ?? false;
  }

  get meta() {
    return this.#meta;
  }

  async start(info) {
    if (this.state !== 'idle') return this.#meta;
    const Recording = this.#Recording ?? globalThis.MediaRecorder;
    if (typeof Recording !== 'function') {
      throw codedError(
        'recording.error.unavailableBrowser',
        'Recording is unavailable in this browser',
      );
    }
    const isSupported = (mime) => Recording.isTypeSupported(mime);
    const format = formatOf(isSupported, this.#formats);
    if (!format) {
      throw codedError(
        'recording.error.cannotRecord',
        'This browser cannot record video',
      );
    }
    this.#sound = fillSound(this.#mixer.track, (error) => this.#fail(error));
    try {
      return await this.#open(Recording, format, info);
    } catch (error) {
      this.#sound.stop();
      throw error;
    }
  }

  async #open(Recording, format, info) {
    const tracks = [this.#compositor.track, this.#sound.track];
    const options = optionsOf(format, this.#quality);
    const stream = this.#streamOf(tracks);
    const recorder = new Recording(stream, options);
    const { mime, extension } = format;
    const meta = createMeta({ ...info, mime, extension });
    await this.#writer.open(meta.id, meta);
    this.format = format;
    this.id = meta.id;
    this.#meta = meta;
    this.#part = this.#listen(recorder);
    try {
      this.#sound.start();
      recorder.start(TIMESLICE_MS);
    } catch (error) {
      unlisten(this.#part);
      await this.#writer.abort(meta.id, 0).catch(ignore);
      throw error;
    }
    this.#since = this.#now();
    this.#aliveAt = this.#since;
    this.#aliveTimer = setInterval(() => this.#checkAlive(), ALIVE_MS);
    this.#setState('recording');
    this.#posterTimer = setTimeout(() => this.#takePoster(), POSTER_MS);
    return meta;
  }

  pause() {
    if (this.state !== 'recording' || this.#stopping) return;
    const at = performance.now();
    this.#setState('paused');
    this.#take(async () => {
      await this.#endSound(at);
      this.#part.recorder.pause();
    });
    this.#writer.pause(this.id).catch((error) => this.#fail(error));
  }

  resume() {
    if (this.state !== 'paused' || this.#stopping) return;
    this.#setState('recording');
    this.#take(() => {
      if (this.#isCut) return;
      this.#since = this.#now();
      this.#aliveAt = this.#since;
      this.#sound.start();
      this.#part.recorder.resume();
    });
    this.#writer.resume(this.id).catch((error) => this.#fail(error));
  }

  stop(extra = {}) {
    const isOpen = this.state === 'recording' || this.state === 'paused';
    if (!isOpen) return Promise.resolve(this.#meta);
    this.#stopping ??= this.#finish(extra);
    return this.#stopping;
  }

  async #store(chunk, duration) {
    this.size = await this.#writer.write(this.id, chunk, duration);
    this.emit('progress', { size: this.size, duration });
  }

  #listen(recorder) {
    const send = (chunk, duration) => this.#store(chunk, duration);
    const queue = new ChunkQueue(send, (error) => this.#fail(error));
    const onData = ({ data }) => {
      this.#checkAlive();
      if (this.#isCut || data.size === 0) return;
      this.#storedMs = this.activeMs;
      queue.push(data, this.#storedMs);
    };
    const onError = (event) => {
      this.#fail(
        event.error ??
          codedError('recording.error.recorderFailed', 'The recorder failed'),
      );
    };
    recorder.addEventListener('dataavailable', onData);
    recorder.addEventListener('error', onError);
    return { recorder, queue, onData, onError };
  }

  #take(step) {
    const fail = (error) => this.#fail(error);
    this.#turn = this.#turn.then(step).catch(fail);
  }

  async #endSound(at) {
    await this.#sound.finish(at);
    this.#freeze();
  }

  #freeze() {
    this.#checkAlive();
    this.#accrued = this.activeMs;
    this.#since = null;
  }

  #checkAlive() {
    const now = this.#now();
    const still = now - this.#aliveAt;
    this.#aliveAt = now;
    if (this.#isCut || this.#since === null || still < STILL_MS) return;
    this.#isCut = true;
    this.#accrued = this.#storedMs;
    this.#since = null;
    this.#sound.stop();
    if (this.#stopping) return;
    const text = 'The device stood still for too long';
    this.#fail(codedError('recording.error.stoodStill', text));
  }

  #setState(state) {
    this.state = state;
    this.emit('state', state);
  }

  #fail(error) {
    if (this.error) return;
    this.error = error;
    this.emit('failure', error);
    this.stop().catch(ignore);
  }

  #takePoster() {
    this.#poster ??= this.#savePoster();
    return this.#poster;
  }

  async #savePoster() {
    try {
      const canvas = this.#compositor.canvas;
      const blob = await new Promise((resolve) => {
        canvas.toBlob(resolve, POSTER_TYPE, POSTER_QUALITY);
      });
      if (!blob) return;
      const bytes = await blob.arrayBuffer();
      await this.#writer.poster(this.id, bytes);
    } catch {
      return undefined;
    }
  }

  async #finish(extra) {
    const part = this.#part;
    const at = performance.now();
    clearTimeout(this.#posterTimer);
    clearInterval(this.#aliveTimer);
    await this.#turn;
    try {
      await this.#endSound(at);
      await drainPart(part);
      await this.#takePoster();
      const duration = this.#accrued;
      const id = this.id;
      const failed = part.queue.error !== null;
      const people = extra.people;
      const meta = failed
        ? await this.#writer.abort(id, duration)
        : await this.#writer.close(id, duration, people);
      this.#meta = meta;
      return meta;
    } finally {
      this.#sound.stop();
      this.#setState('stopped');
    }
  }
}

export { FORMATS, TRANSFER_BYTES, formatOf, optionsOf, ChunkQueue };
export { RecordingWriter, Recorder };
