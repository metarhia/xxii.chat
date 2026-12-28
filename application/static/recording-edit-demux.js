import { readerOf } from './recording-remux.js';
import { t } from './locale.js';
import { mp4Tracks, mp4Time, readSound } from './recording-remux-mp4.js';
import { boxesOf, viewOf } from './recording-mp4.js';
import {
  opusPacketOf,
  opusSkip,
  opusSound,
  otherSound,
} from './recording-sound-cut.js';
import {
  EBML_HEADER,
  SEGMENT,
  INFO,
  CLUSTER,
  TRACKS,
  TIMECODE,
  SEGMENT_CHILDREN,
  childrenOf,
  unsignedOf,
  scaleOf,
  readElement,
  readSize,
  isWebm,
  readNext,
} from './recording-webm.js';

const BLOCK = 8 * 1024 * 1024;
const BLOCK_HEAD = 16;
const UNIT = 1000;
const MAX_METADATA = 8 * 1024 * 1024;

class DemuxError extends Error {
  constructor(code, cause) {
    super(t(code), { cause });
    this.code = code;
  }
}

const check = (ok) => {
  if (!ok) throw new DemuxError('recording.error.mediaDecode');
};

const hex = (n) => n.toString(16).padStart(2, '0');
const pad = (n) => String(n).padStart(2, '0');
const ascii = (bytes) => String.fromCharCode(...bytes);

const boxMap = (data, start, end = data.length) => {
  const read = (at, size) => data.subarray(at, at + size);
  const map = new Map();
  for (const item of boxesOf(read, start, end)) {
    map.set(item.type, data.subarray(item.start, item.end));
  }
  return map;
};

const avcCodec = (avcC) => `avc1.${hex(avcC[1])}${hex(avcC[2])}${hex(avcC[3])}`;

const av1Codec = (av1C) => {
  const tier = av1C[2] & 128 ? 'H' : 'M';
  const depth = av1C[2] & 64 ? 10 + ((av1C[2] >> 4) & 2) : 8;
  return `av01.${av1C[1] >> 5}.${pad(av1C[1] & 31)}${tier}.${pad(depth)}`;
};

const descriptorAt = (bytes, at) => {
  const tag = bytes[at++];
  let size = 0;
  for (let i = 0; i < 4; i++) {
    const byte = bytes[at++];
    size = size * 128 + (byte & 127);
    if (!(byte & 128)) break;
  }
  check(at + size <= bytes.length);
  return { tag, start: at, end: at + size };
};

const aacCodec = (asc) => {
  let type = asc[0] >> 3;
  if (type === 31) type = 32 + (((asc[0] & 7) << 3) | (asc[1] >> 5));
  return `mp4a.40.${type}`;
};

const esdsConfig = (esds) => {
  const es = descriptorAt(esds, 4);
  check(es.tag === 3);
  const flags = esds[es.start + 2];
  let at = es.start + 3;
  if (flags & 128) at += 2;
  if (flags & 64) at += 1 + esds[at];
  if (flags & 32) at += 2;
  const config = descriptorAt(esds, at);
  check(config.tag === 4);
  const type = esds[config.start];
  if (type === 0x69 || type === 0x6b) return { codec: 'mp3' };
  check(type === 0x40 || type === 0x66 || type === 0x67);
  const info = descriptorAt(esds, config.start + 13);
  check(info.tag === 5);
  const description = esds.slice(info.start, info.end);
  return { codec: aacCodec(description), description };
};

const opusHeadOf = (dOps) => {
  const view = viewOf(dOps);
  const family = dOps[10];
  const channels = dOps[1];
  const head = new Uint8Array(19 + (family ? 2 + channels : 0));
  const out = viewOf(head);
  head.set(new TextEncoder().encode('OpusHead'));
  head[8] = 1;
  head[9] = channels;
  out.setUint32(12, view.getUint32(4), true);
  out.setInt16(16, view.getInt16(8), true);
  head[18] = family;
  if (family) head.set(dOps.subarray(11, 13 + channels), 19);
  return head;
};

const mp4VideoConfig = (stsd) => {
  const type = ascii(stsd.subarray(12, 16));
  const end = 8 + viewOf(stsd).getUint32(8);
  const entry = stsd.subarray(16, end);
  const view = viewOf(entry);
  const size = {
    codedWidth: view.getUint16(24),
    codedHeight: view.getUint16(26),
  };
  const items = boxMap(entry, 78);
  if (type === 'avc1' || type === 'avc3') {
    const description = items.get('avcC');
    check(description);
    return { codec: avcCodec(description), description, ...size };
  }
  if (type === 'av01') {
    const description = items.get('av1C');
    check(description);
    return { codec: av1Codec(description), description, ...size };
  }
  if (type === 'vp09') {
    const vpcC = items.get('vpcC');
    check(vpcC);
    const codec = `vp09.${pad(vpcC[4])}.${pad(vpcC[5])}.${pad(vpcC[6] >> 4)}`;
    return { codec, ...size };
  }
  return check(false);
};

const mp4AudioConfig = (stsd) => {
  const type = ascii(stsd.subarray(12, 16));
  const end = 8 + viewOf(stsd).getUint32(8);
  const entry = stsd.subarray(16, end);
  const view = viewOf(entry);
  const version = view.getUint16(8);
  check(version === 0 || version === 1);
  const numberOfChannels = view.getUint16(16);
  const sampleRate = view.getUint32(24) / 65536;
  const items = boxMap(entry, version ? 44 : 28);
  if (type === 'Opus') {
    const dOps = items.get('dOps');
    check(dOps);
    const description = opusHeadOf(dOps);
    return { codec: 'opus', sampleRate: 48000, numberOfChannels, description };
  }
  check(type === 'mp4a' && items.get('esds'));
  const config = esdsConfig(items.get('esds'));
  return { ...config, sampleRate, numberOfChannels };
};

const mp4Demux = async (file, read, signal) => {
  const { tracks } = await mp4Tracks(file, read, signal);
  const samplesOf = (track) =>
    track.samples.map((s) => ({
      at: s.at,
      size: s.size,
      key: s.key,
      time: Math.round(mp4Time(track, s) * 1000),
      dts: Math.round(mp4Time(track, s, 0) * 1000),
    }));
  const video = tracks.find((t) => t.kind === 'vide');
  const audio = tracks.find((t) => t.kind === 'soun');
  if (audio) await readSound(file, [audio], signal, UNIT);
  return {
    video: { config: mp4VideoConfig(video.stsd), samples: samplesOf(video) },
    audio: audio
      ? {
          config: mp4AudioConfig(audio.stsd),
          samples: samplesOf(audio),
          sound: audio.sound,
        }
      : null,
  };
};

const floatOf = (bytes, item) => {
  const view = viewOf(bytes.subarray(item.start, item.end));
  if (item.end - item.start === 4) return view.getFloat32(0);
  if (item.end - item.start === 8) return view.getFloat64(0);
  return 0;
};

const trackEntryOf = (bytes) => {
  const items = childrenOf(bytes, { start: 0, end: bytes.length });
  check(items);
  const find = (list, id) => list.find((item) => item.id === id);
  const uint = (list, id, fallback) => {
    const item = find(list, id);
    return item ? unsignedOf(bytes, item) : fallback;
  };
  const codecItem = find(items, 0x86);
  const privateItem = find(items, 0x63a2);
  const videoItem = find(items, 0xe0);
  const audioItem = find(items, 0xe1);
  const video = videoItem ? childrenOf(bytes, videoItem) : [];
  const audio = audioItem ? childrenOf(bytes, audioItem) : [];
  check(video && audio);
  const rate = find(audio, 0xb5);
  return {
    number: uint(items, 0xd7),
    type: uint(items, 0x83),
    codec: codecItem
      ? ascii(bytes.subarray(codecItem.start, codecItem.end)).replace(
          /\0+$/,
          '',
        )
      : '',
    private: privateItem
      ? bytes.slice(privateItem.start, privateItem.end)
      : null,
    width: uint(video, 0xb0, 0),
    height: uint(video, 0xba, 0),
    sampleRate: rate ? floatOf(bytes, rate) : 8000,
    channels: uint(audio, 0x9f, 1),
    delay: uint(items, 0x56aa, null),
  };
};

const webmVideoConfig = async (entry, samples, read) => {
  const size = { codedWidth: entry.width, codedHeight: entry.height };
  const description = entry.private;
  if (entry.codec === 'V_VP8') return { codec: 'vp8', ...size };
  if (entry.codec === 'V_VP9') {
    const [first] = await read(samples[0].at, 1);
    const profile = ((first >> 5) & 1) | ((first >> 3) & 2);
    const depth = profile > 1 ? 10 : 8;
    return { codec: `vp09.${pad(profile)}.10.${pad(depth)}`, ...size };
  }
  if (entry.codec === 'V_AV1' && description) {
    return { codec: av1Codec(description), description, ...size };
  }
  if (entry.codec === 'V_MPEG4/ISO/AVC' && description) {
    return { codec: avcCodec(description), description, ...size };
  }
  return check(false);
};

const webmAudioConfig = (entry) => {
  const numberOfChannels = entry.channels;
  if (entry.codec === 'A_OPUS') {
    check(entry.private?.length >= 19);
    const description = entry.private.slice();
    viewOf(description).setUint16(10, 0, true);
    return { codec: 'opus', sampleRate: 48000, numberOfChannels, description };
  }
  const description = entry.private;
  check(entry.codec === 'A_AAC' && description);
  const codec = aacCodec(description);
  return { codec, sampleRate: entry.sampleRate, numberOfChannels, description };
};

const webmSoundOf = ({ codec, private: head, delay }, samples) => {
  const times = samples.map(({ time }) => time);
  if (codec !== 'A_OPUS') return otherSound(times, UNIT);
  const packets = samples.map(({ toc }) => opusPacketOf(toc));
  const lead = opusSkip(head, delay) * UNIT;
  const isPlain = head[18] === 0;
  return opusSound(times, packets, { unit: UNIT, lead, isPlain });
};

const webmDemux = async (file, read, signal) => {
  const at = async (pos) => {
    const item = await readElement(read, pos, file.size);
    check(item && item.start <= file.size && item.end <= file.size);
    return item;
  };
  const header = await at(0);
  check(header.id === EBML_HEADER && header.end > 0);
  const segment = await at(header.end);
  check(segment.id === SEGMENT);
  const nextAt = async (pos, isOpen = true) => {
    const isLast = isOpen && segment.end < 0;
    const next = await readNext(read, pos, file.size, isLast);
    check(next.element || next.isOver);
    return next.element ?? { end: file.size, start: file.size };
  };
  const limit = segment.end < 0 ? file.size : segment.end;
  const lists = new Map();
  const layout = { ebml: await read(0, header.end), info: [], tracks: null };
  let scale = 1000000;
  let video = null;
  let audio = null;
  const addBlock = async (block, ticks, group) => {
    const length = Math.min(BLOCK_HEAD, block.end - block.start);
    const head = await read(block.start, length);
    const track = readSize(head, 0);
    check(track && head.length >= track.length + 3);
    const list = lists.get(track.value);
    if (!list) return;
    const flags = head[track.length + 2];
    check(!(flags & 6));
    const relative = viewOf(head).getInt16(track.length);
    const time = Math.round(((ticks + relative) * scale) / 1000);
    const start = block.start + track.length + 3;
    const key = group ? group.key : Boolean(flags & 128);
    const sample = { at: start, size: block.end - start, key, time, dts: time };
    if (track.value === audio?.number) {
      sample.toc = head.slice(track.length + 3, track.length + 5);
    }
    list.push(sample);
  };
  for (let pos = segment.start; pos < limit;) {
    signal.throwIfAborted();
    const item = await nextAt(pos);
    if (item.id === CLUSTER) {
      check(video);
      const end = item.end < 0 ? limit : item.end;
      const isOpen = item.end < 0 || item.isTorn;
      let ticks = 0;
      let start = item.start;
      while (start < end) {
        const child = await nextAt(start, isOpen);
        const isNext = SEGMENT_CHILDREN.has(child.id);
        if (item.end < 0 && isNext) break;
        check(!isNext && child.end >= child.start && child.end <= end);
        if (child.id === TIMECODE) {
          check(child.end - child.start <= 8);
          const bytes = await read(child.start, child.end - child.start);
          ticks = unsignedOf(bytes, { start: 0, end: bytes.length });
        } else if (child.id === 0xa3) {
          await addBlock(child, ticks, null);
        } else if (child.id === 0xa0) {
          const group = { key: true };
          let block = null;
          for (let p = child.start; p < child.end;) {
            const sub = await at(p);
            check(sub.end >= sub.start && sub.end <= child.end);
            if (sub.id === 0xa1) block = sub;
            if (sub.id === 0xfb) group.key = false;
            p = sub.end;
          }
          check(block);
          await addBlock(block, ticks, group);
        }
        start = child.end;
      }
      pos = start;
      continue;
    }
    check(item.end >= item.start);
    if (item.id === INFO || item.id === TRACKS) {
      check(item.end - item.start <= MAX_METADATA);
      const data = await read(item.start, item.end - item.start);
      const items = childrenOf(data, { start: 0, end: data.length });
      check(items);
      if (item.id === INFO) {
        scale = scaleOf(data, items);
        layout.info = items
          .filter((b) => [0x2ad7b1, 0x4d80, 0x5741].includes(b.id))
          .map((b) => data.slice(b.at, b.end));
      } else {
        layout.tracks = data.slice();
      }
      for (const entry of item.id === TRACKS ? items : []) {
        if (entry.id !== 0xae) continue;
        const track = trackEntryOf(data.subarray(entry.start, entry.end));
        if (track.type === 1 && !video) video = track;
        else if (track.type === 2 && !audio) audio = track;
        else continue;
        lists.set(track.number, []);
      }
    }
    pos = item.end;
  }
  const videoSamples = lists.get(video?.number) ?? [];
  check(videoSamples[0]?.key);
  const audioSamples = audio ? lists.get(audio.number) : [];
  return {
    video: {
      config: await webmVideoConfig(video, videoSamples, read),
      samples: videoSamples,
      number: video.number,
    },
    audio: audioSamples.length
      ? {
          config: webmAudioConfig(audio),
          sound: webmSoundOf(audio, audioSamples),
          samples: audioSamples,
          number: audio.number,
        }
      : null,
    webm: { ...layout, scale },
  };
};

const demuxFile = async (file, signal) => {
  const read = readerOf(file, signal);
  const head = await read(0, Math.min(4, file.size));
  try {
    return await (isWebm(head) ? webmDemux : mp4Demux)(file, read, signal);
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof DemuxError) throw error;
    throw new DemuxError('recording.error.mediaDecode', error);
  }
};

const blockReaderOf = (file, signal) => {
  let block = null;
  let next = null;
  const load = (start) => {
    const end = Math.min(file.size, start + BLOCK);
    const bytes = file
      .slice(start, end)
      .arrayBuffer(signal)
      .then((buffer) => new Uint8Array(buffer));
    bytes.catch(() => {});
    return { start, end, bytes };
  };
  return async (at, size) => {
    signal.throwIfAborted();
    if (size > BLOCK) {
      const buffer = await file.slice(at, at + size).arrayBuffer(signal);
      return new Uint8Array(buffer);
    }
    if (!block || at < block.start || at + size > block.end) {
      const ahead = next && at >= next.start && at + size <= next.end;
      block = ahead ? next : load(at);
      next = block.end < file.size ? load(block.end) : null;
    }
    const bytes = await block.bytes;
    if (bytes.length !== block.end - block.start) {
      throw new Error('Incomplete recording range.');
    }
    return bytes.subarray(at - block.start, at - block.start + size);
  };
};

export { DemuxError, demuxFile, blockReaderOf, mp4VideoConfig };
