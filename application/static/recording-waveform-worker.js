import { audioReader } from './recording-audio-reader.js';
import { mp4AudioOf } from './recording-mp4-audio.js';
import { webmAudioOf } from './recording-webm-audio.js';
import { recordingSource } from './recording-client.js';

const WINDOW_MS = 50;
const RESULT_BATCH = 1024;
const MAX_PACKET_BYTES = 256 * 1024;
const MAX_QUEUED = 4;
const MAX_QUEUED_BYTES = 256 * 1024;
const MAX_QUEUED_US = 500000;
const PUBLISH_MS = 200;

const rememberDiscard = (pending, packet) => {
  if (!packet.discard) return;
  const start = packet.timestamp;
  const end = start + (packet.duration || 0);
  const item = { discard: packet.discard, end };
  const list = pending.get(start);
  if (list) list.push(item);
  else pending.set(start, [item]);
};

const takeDiscard = (pending, timestamp, frameEnd = timestamp) => {
  let chosen = null;
  for (const [start, list] of pending) {
    for (let index = 0; index < list.length; index++) {
      const item = list[index];
      const inside = timestamp > start && timestamp < item.end;
      const covered = start > timestamp && start < frameEnd;
      if (timestamp !== start && !inside && !covered) continue;
      const exact = timestamp === start;
      if (chosen && !exact) continue;
      chosen = { start, list, index };
      if (exact) break;
    }
    if (chosen) break;
  }
  if (!chosen) return 0;
  const { discard } = chosen.list.splice(chosen.index, 1)[0];
  if (!chosen.list.length) pending.delete(chosen.start);
  return discard;
};

const releaseQueue = (queue, left) => {
  let bytes = 0;
  let us = 0;
  while (queue.length > left) {
    const item = queue.shift();
    bytes += item.bytes;
    us += item.us;
  }
  return { bytes, us };
};

const waveformOf = (duration, edit, publish) => {
  let channels = [];
  let rate = 0;
  let counts = 0;
  let index = 0;
  let sent = 0;
  let used = 0;
  let peak = 0;
  let updated = performance.now();
  const output = new Float32Array(RESULT_BATCH * 2);
  const flush = (done = false) => {
    if (!used && !done) return;
    publish(sent, output.slice(0, used), done);
    sent = index;
    used = 0;
    updated = performance.now();
  };
  const finish = (unknown = false) => {
    let rms = Number.NaN;
    let max = Number.NaN;
    if (!unknown && counts) {
      rms = 0;
      max = peak;
      for (const channel of channels) {
        rms = Math.max(rms, Math.sqrt(channel.square / counts));
      }
    }
    for (const channel of channels) channel.square = 0;
    output[used++] = rms;
    output[used++] = max;
    index++;
    peak = 0;
    counts = 0;
    if (used === output.length) flush();
  };
  let lead = 0;
  const add = (audio, discard) => {
    const { sampleRate, numberOfChannels, numberOfFrames } = audio;
    if (!rate) {
      rate = sampleRate;
      lead = Math.round((edit.lead || 0) * rate);
      channels = Array.from(
        { length: numberOfChannels },
        (unused, planeIndex) => ({
          square: 0,
          options: { planeIndex, format: 'f32-planar' },
          data: null,
        }),
      );
    }
    if (rate !== sampleRate || channels.length !== numberOfChannels) {
      throw new Error('The audio format changed inside the video.');
    }
    for (const channel of channels) {
      if (!channel.data || channel.data.length < numberOfFrames) {
        channel.data = new Float32Array(numberOfFrames);
      }
      audio.copyTo(channel.data, channel.options);
    }
    const dropped = Math.min(Math.max(lead, 0), numberOfFrames);
    lead -= dropped;
    const origin = Math.round((audio.timestamp * rate) / 1000000);
    const trim = Math.round((discard * rate) / 1000000);
    const frames = Math.max(0, numberOfFrames - Math.max(0, trim));
    const step = (WINDOW_MS * rate) / 1000;
    const end = Math.min(
      origin + frames,
      Math.ceil(Math.min(duration / 1000, edit.end) * rate),
    );
    let at = Math.max(
      origin + dropped - Math.min(0, trim),
      Math.ceil(edit.delay * rate),
      Math.ceil(index * step),
    );
    while (at < end) {
      const target = Math.floor(at / step);
      for (let gap = index; gap < target; gap++) finish(!counts);
      const next = Math.min(end, Math.ceil((index + 1) * step));
      for (const channel of channels) {
        const { data } = channel;
        let square = channel.square;
        let max = peak;
        for (let i = at - origin; i < next - origin; i++) {
          const value = data[i];
          square += value * value;
          max = Math.max(max, Math.abs(value));
        }
        channel.square = square;
        peak = max;
      }
      counts += next - at;
      at = next;
    }
    if (performance.now() - updated >= PUBLISH_MS) flush();
  };
  return {
    add,
    done() {
      if (!rate) throw new Error('The audio track did not decode.');
      if (counts) finish();
      flush(true);
    },
  };
};

const analyze = async ({ file: blob, recording, duration }) => {
  const file = recording ? recordingSource(recording) : blob;
  const read = audioReader(file);
  const head = await read(0, Math.min(4, file.size));
  const webm =
    head[0] === 0x1a &&
    head[1] === 0x45 &&
    head[2] === 0xdf &&
    head[3] === 0xa3;
  const { config, samples, edit } = await (webm ? webmAudioOf : mp4AudioOf)(
    file,
    read,
  );
  const { supported } = await globalThis.AudioDecoder.isConfigSupported(config);
  if (!supported) {
    throw new Error('The browser cannot decode this audio track.');
  }
  const publish = (start, values, done) => {
    self.postMessage({ start, values, done }, [values.buffer]);
  };
  const wave = waveformOf(duration, edit, publish);
  const pending = new Map();
  const queuedWork = [];
  let queuedBytes = 0;
  let queuedUs = 0;
  let failure = null;
  let last = -Infinity;
  let rejectFlush = () => {};
  const failed = new Promise((resolve, reject) => {
    rejectFlush = reject;
    void resolve;
  });
  failed.catch(() => {});
  const stopped = (error) => {
    failure ??= error;
    rejectFlush(failure);
  };
  let releaseQueued = () => {};
  const frameEndOf = (audio) => {
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      return audio.timestamp + audio.duration;
    }
    const span = (audio.numberOfFrames * 1000000) / audio.sampleRate;
    return audio.timestamp + Math.round(span);
  };
  const decoder = new globalThis.AudioDecoder({
    output: (audio) => {
      try {
        const discard = takeDiscard(
          pending,
          audio.timestamp,
          frameEndOf(audio),
        );
        if (!failure) wave.add(audio, discard);
      } catch (error) {
        stopped(error);
      } finally {
        audio.close();
        releaseQueued();
      }
    },
    error: (error) => {
      stopped(error);
      releaseQueued();
    },
  });
  const room = () =>
    decoder.decodeQueueSize < MAX_QUEUED &&
    queuedBytes < MAX_QUEUED_BYTES &&
    queuedUs < MAX_QUEUED_US;
  const waiters = new Set();
  const wake = () => {
    const closed = failure || decoder.state !== 'configured';
    if (!room() && !closed) return;
    const waiting = [...waiters];
    waiters.clear();
    for (const resolve of waiting) resolve();
  };
  releaseQueued = () => {
    const decoding = decoder.state === 'configured';
    const left = decoding ? decoder.decodeQueueSize : 0;
    const released = releaseQueue(queuedWork, left);
    queuedBytes -= released.bytes;
    queuedUs -= released.us;
    wake();
  };
  decoder.addEventListener('dequeue', releaseQueued);
  const wait = () =>
    new Promise((resolve, reject) => {
      const finish = () => {
        waiters.delete(finish);
        if (failure || decoder.state !== 'configured') {
          const closed = new Error('The audio decoder closed.');
          reject(failure ?? closed);
          return;
        }
        resolve();
      };
      if (room() || failure || decoder.state !== 'configured') {
        finish();
        return;
      }
      waiters.add(finish);
    });
  try {
    decoder.configure(config);
    for await (const packet of samples) {
      if (failure) throw failure;
      if (packet.timestamp >= duration * 1000) break;
      if (!(packet.timestamp >= last) || !(packet.duration >= 0)) {
        throw new Error('Unsupported audio timestamps.');
      }
      last = packet.timestamp;
      const bytes = packet.data ?? read(packet.at, packet.size);
      const data = bytes instanceof Uint8Array ? bytes : await bytes;
      if (!data?.length || data.length > MAX_PACKET_BYTES) {
        throw new Error('The audio packet is too large.');
      }
      await wait();
      queuedWork.push({ bytes: data.length, us: packet.duration || 0 });
      queuedBytes += data.length;
      queuedUs += packet.duration || 0;
      rememberDiscard(pending, packet);
      decoder.decode(
        new globalThis.EncodedAudioChunk({
          type: 'key',
          data,
          timestamp: packet.timestamp,
          duration: packet.duration,
        }),
      );
      releaseQueued();
    }
    await Promise.race([decoder.flush(), failed]);
    if (failure) throw failure;
    for (const list of pending.values()) {
      if (list.length) throw new Error('Incomplete audio decode.');
    }
    wave.done();
  } finally {
    if (decoder.state !== 'closed') decoder.close();
    releaseQueued();
  }
};

if (typeof globalThis.AudioDecoder === 'function') {
  self.onmessage = ({ data }) => {
    analyze(data).catch((error) => self.postMessage({ error: error.message }));
  };
}

export { rememberDiscard, releaseQueue, takeDiscard, waveformOf };
