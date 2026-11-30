import { audioReader } from './recording-audio-reader.js';
import { mp4AudioOf } from './recording-mp4-audio.js';
import { webmAudioOf } from './recording-webm-audio.js';

const WINDOW_MS = 50;
const DECODE_BATCH = 1024;
const RESULT_BATCH = 1024;
const MAX_PACKET_BYTES = 1024 * 1024;
const PUBLISH_MS = 200;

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
  const finish = () => {
    let rms = 0;
    for (const channel of channels) {
      if (counts) rms = Math.max(rms, Math.sqrt(channel.square / counts));
      channel.square = 0;
    }
    output[used++] = rms;
    output[used++] = peak;
    index++;
    peak = 0;
    counts = 0;
    if (used === output.length) flush();
  };
  const add = (audio, discard) => {
    const { sampleRate, numberOfChannels, numberOfFrames } = audio;
    if (!rate) {
      rate = sampleRate;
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
    const origin = Math.round((audio.timestamp * rate) / 1000000);
    const trim = Math.round((discard * rate) / 1000000);
    const frames = Math.max(0, numberOfFrames - Math.max(0, trim));
    const step = (WINDOW_MS * rate) / 1000;
    const end = Math.min(
      origin + frames,
      Math.ceil(Math.min(duration / 1000, edit.end) * rate),
    );
    let at = Math.max(
      origin - Math.min(0, trim),
      Math.ceil(edit.delay * rate),
      Math.ceil(index * step),
    );
    while (at < end) {
      const target = Math.floor(at / step);
      for (let gap = index; gap < target; gap++) finish();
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
      finish();
      flush(true);
    },
  };
};

const analyze = async ({ file, duration }) => {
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
  const padding = new Map();
  let failure = null;
  const decoder = new globalThis.AudioDecoder({
    output: (audio) => {
      try {
        if (!failure) wave.add(audio, padding.get(audio.timestamp) ?? 0);
      } catch (error) {
        failure = error;
      } finally {
        padding.delete(audio.timestamp);
        audio.close();
      }
    },
    error: (error) => {
      failure = error;
    },
  });
  const decode = ({ timestamp, duration, discard }, data) => {
    if (failure) throw failure;
    if (discard) padding.set(timestamp, discard);
    decoder.decode(
      new globalThis.EncodedAudioChunk({
        type: 'key',
        data,
        timestamp,
        duration,
      }),
    );
  };
  try {
    decoder.configure(config);
    let batch = 0;
    for await (const packet of samples) {
      if (packet.timestamp >= duration * 1000) break;
      if (packet.size > MAX_PACKET_BYTES) {
        throw new Error('The audio packet is too large.');
      }
      const pending = packet.data ?? read(packet.at, packet.size);
      decode(packet, pending instanceof Uint8Array ? pending : await pending);
      if (++batch === DECODE_BATCH) {
        await decoder.flush();
        batch = 0;
      }
    }
    await decoder.flush();
    if (failure) throw failure;
    wave.done();
  } finally {
    if (decoder.state !== 'closed') decoder.close();
  }
};

self.onmessage = ({ data }) => {
  analyze(data).catch((error) => self.postMessage({ error: error.message }));
};
