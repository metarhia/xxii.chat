'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { test } = require('node:test');
const {
  soundClock,
  opusSound,
  aacSound,
  otherSound,
  cutSound,
  keptOf,
  gateOf,
} = require('../application/static/recording-sound-cut.js');
const {
  opusDuration,
} = require('../application/static/recording-webm-audio.js');
const { LATE_PACKETS } = require('./recording-edit-fixture.js');
const { createMuxer } = require('../application/static/recording-edit-mux.js');
const { demuxFile } = require('../application/static/recording-edit-demux.js');
const {
  readerOf,
  planRemux,
  copyRemux,
} = require('../application/static/recording-remux.js');
const {
  webmAudioOf,
} = require('../application/static/recording-webm-audio.js');
const { mp4AudioOf } = require('../application/static/recording-mp4-audio.js');
const { smartRemux } = require('../application/static/recording-smart-cut.js');

const HELD = 60;
const MEMORY = 28;
const OVERLAP = 2.5;
const PLACE = 2;
const JITTER = 11;
const HOLE = 40;
const DURATION = 32000;
const PRE_SKIP = 3840;
const LEAD = PRE_SKIP / 48;
const SILENT = 0xfffe;
const LATE = [0, 2, 5, 7, JITTER];
const HEADS = {
  2.5: [0xe0],
  10: [0xf0],
  20: [0xf8],
  60: [0xfb, 3],
  120: [0xfb, 6],
};
const COPIES = { planRemux, smartRemux };
const signal = new AbortController().signal;

const timelineOf = (ranges) => {
  let output = 0;
  const kept = ranges.map(([start, end]) => {
    const range = { start, end, output };
    output += end - start;
    return range;
  });
  return { kept, duration: output };
};

const twentyCuts = timelineOf(
  Array.from({ length: 21 }, (_, i) => [i * 1500, i * 1500 + 1000]),
);

const steady = (count) => Array.from({ length: count }, (_, i) => i * HELD);
const lateBy = (index) => LATE[index % LATE.length];
const jitter = steady(Math.ceil(DURATION / HELD)).map(
  (at, i) => at + lateBy(i),
);

const packetsOf = (spans) => spans.map((span) => ({ span, isCelt: true }));

const cut = (times, timeline, duration = DURATION) => {
  const packets = packetsOf(times.map(() => HELD));
  return cutSound(
    opusSound(times, packets, { unit: 1 }),
    timeline,
    duration,
    1,
  );
};

const chunkOf = (timestamp, duration, type, data) => ({
  timestamp,
  duration,
  type,
  byteLength: data.length,
  copyTo: (target) => target.set(data),
});

const avcC = Uint8Array.of(1, 100, 0, 31, 255, 225, 0, 1, 103, 1, 0, 1, 104);

const opusHead = (preSkip) => {
  const head = new Uint8Array(19);
  head.set(new TextEncoder().encode('OpusHead'));
  head[8] = 1;
  head[9] = 1;
  new DataView(head.buffer).setUint16(10, preSkip, true);
  return head;
};

const recordingOf = (extension, options = {}) => {
  const { times = jitter, spans = times.map(() => HELD) } = options;
  const { preSkip = 0, duration = DURATION, heads = HEADS } = options;
  const isMp4 = extension === 'mp4';
  const chunks = [];
  const tracks = [
    { kind: 'video', codec: isMp4 ? 'avc' : 'vp8', width: 128, height: 72 },
    { kind: 'audio', codec: 'opus', sampleRate: 48000, channels: 1 },
  ];
  const muxer = createMuxer(extension, tracks, duration, (bytes) => {
    chunks.push(bytes);
  });
  const video = { decoderConfig: { description: isMp4 ? avcC : undefined } };
  const audio = { decoderConfig: { description: opusHead(preSkip) } };
  for (let i = 0; i * 1000 < duration * 30; i++) {
    const at = Math.max(1, Math.round((i * 1000000) / 30));
    const type = i % 15 === 0 ? 'key' : 'delta';
    const data = Uint8Array.of(0, 0, 0, 1, i % 256);
    muxer.push('video', chunkOf(at, 33333, type, data), video);
  }
  for (const [i, time] of times.entries()) {
    const data = Uint8Array.of(...heads[spans[i]], i >> 8, i & 255);
    const chunk = chunkOf(time * 1000, spans[i] * 1000, 'key', data);
    muxer.push('audio', chunk, audio);
  }
  muxer.finish();
  return new Blob(chunks);
};

const copyOf = async (file, plan) => {
  const chunks = [];
  await copyRemux(file, plan, (bytes) => chunks.push(bytes.slice()), signal);
  const copy = new Blob(chunks);
  assert.equal(copy.size, plan.size);
  return copy;
};

const cutCopy = async (
  name,
  file,
  extension,
  timeline,
  duration = DURATION,
) => {
  const plan = await COPIES[name](file, extension, timeline, duration, signal);
  assert.deepEqual(plan.timeline, timeline);
  return copyOf(file, plan);
};

const preSkipOf = async (file) => {
  const bytes = Buffer.from(await file.arrayBuffer());
  const at = bytes.indexOf('dOps');
  assert.ok(at > 0);
  return bytes.readUInt16BE(at + 6);
};

const soundIn = async (file) => {
  const { audio } = await demuxFile(file, signal);
  const packets = [];
  let played = audio.samples[0].time / 1000;
  let least = 0;
  let most = 0;
  for (const { at, size, time } of audio.samples) {
    const data = await file.slice(at, at + size).bytes();
    const span = opusDuration(data) / 1000;
    const from = (data[0] & 3) === 3 ? 2 : 1;
    const value = (data[from] << 8) | data[from + 1];
    const index = value === SILENT ? -1 : value;
    least = Math.min(least, time / 1000 - played);
    most = Math.max(most, time / 1000 - played);
    const heard = [played + least, played + most];
    packets.push({ index, span, time: time / 1000, played, heard });
    played += span;
  }
  return packets;
};

const assertPlayed = (packets) => {
  for (const { time, played } of packets) {
    const error = Math.abs(time - played);
    assert.ok(error <= PLACE, `${time} is played at ${played}`);
  }
};

const assertKept = (source, packets, { kept }, options = {}) => {
  const { lead = 0, place = JITTER + PLACE, memory = MEMORY } = options;
  for (const { index, time } of packets) {
    if (index < 0) continue;
    const packet = source.find((item) => item.index === index);
    const range =
      kept.findLast(({ output }) => time >= output - PLACE) ?? kept[0];
    const { start, end, output } = range;
    const starts = [packet.time, packet.played, ...packet.heard];
    for (const at of starts.concat(starts.map((value) => value - lead))) {
      const isAfter = start === 0 || at - memory >= start - 0.01;
      const isBefore = at + packet.span + OVERLAP <= end + 0.01;
      assert.ok(isAfter && isBefore, `packet ${index} at ${at}`);
    }
    const error = Math.abs(time - output - packet.time + start);
    assert.ok(error <= place, `packet ${index} is ${error} ms away`);
  }
};

const assertSilence = (packets, { kept }, lead = 0) => {
  const sound = packets.filter(({ index }) => index >= 0);
  for (const { start, end, output } of kept) {
    const stop = output + end - start;
    const inside = sound.filter(({ time }) => time >= output && time < stop);
    const first = inside[0].time - output;
    const last = stop - inside.at(-1).time - HELD;
    const least = MEMORY + lead + JITTER + HELD + PLACE;
    assert.ok(first <= (start ? least : PLACE), `${first} ms at the start`);
    assert.ok(last <= OVERLAP + JITTER + HELD + PLACE, `${last} ms at the end`);
    assert.equal(inside.at(-1).index - inside[0].index, inside.length - 1);
  }
  const { time, span } = packets.at(-1);
  const { end, start, output } = kept.at(-1);
  assert.ok(Math.abs(time + span - output - end + start) <= PLACE);
};

for (const extension of ['mp4', 'webm']) {
  for (const name of Object.keys(COPIES)) {
    const kind = `${name} of ${extension}`;
    const cutOf = (...args) =>
      cutCopy(name, args[0], extension, ...args.slice(1));

    test(`${kind} keeps the sound of twenty cuts in place`, async () => {
      const file = recordingOf(extension);
      const copy = await cutOf(file, twentyCuts);
      const packets = await soundIn(copy);
      assertPlayed(packets);
      assertKept(await soundIn(file), packets, twentyCuts);
      assertSilence(packets, twentyCuts);
      const { video } = await demuxFile(copy, signal);
      assert.equal(video.samples.length, 21 * 30);
      const keys = video.samples.filter(({ key }) => key);
      assert.deepEqual(
        keys.map(({ time }) => time),
        keys.map((_, i) => i * 500000),
      );
    });

    test(`${kind} lets no removed sound in by late times`, async () => {
      const file = recordingOf(extension, { times: LATE_PACKETS });
      const timeline = timelineOf([
        [0, 1000],
        [1500, 3000],
        [3500, 4000],
      ]);
      const packets = await soundIn(await cutOf(file, timeline));
      assert.ok(packets.some(({ index }) => index >= 0));
      assertPlayed(packets);
      assertKept(await soundIn(file), packets, timeline, { place: 90 });
    });

    test(`${kind} cuts a copy of a copy`, async () => {
      const file = recordingOf(extension);
      const first = timelineOf([
        [500, 2500],
        [4000, 5500],
        [7000, 9000],
        [12000, 15000],
      ]);
      const copy = await cutOf(file, first);
      const source = await soundIn(copy);
      assert.ok(source[0].index < 0);
      const second = timelineOf([
        [500, 1500],
        [2000, 4000],
        [5000, 6500],
        [7000, 8000],
      ]);
      const again = await cutOf(copy, second, first.duration);
      const packets = await soundIn(again);
      assertPlayed(packets);
      assertKept(source, packets, second);
      const third = timelineOf([
        [500, 2000],
        [3000, 5500],
      ]);
      const last = await soundIn(await cutOf(again, third, second.duration));
      assertPlayed(last);
      assertKept(packets, last, third);
      assert.ok(last.filter(({ index }) => index >= 0).length > 50);
    });

    test(`${kind} counts packets of different lengths`, async () => {
      const lengths = [20, 120, 10, 60, 2.5, 60];
      const spans = Array.from({ length: 690 }, (_, i) => lengths[i % 6]);
      let next = 0;
      const times = spans.map((span) => (next += span) - span);
      const file = recordingOf(extension, { times, spans });
      const packets = await soundIn(await cutOf(file, twentyCuts));
      assertPlayed(packets);
      assertKept(await soundIn(file), packets, twentyCuts, { place: PLACE });
      assert.ok(packets.filter(({ index }) => index >= 0).length > 300);
    });

    test(`${kind} fills the holes of the source`, async () => {
      const times = steady(300).map(
        (time, i) => time + Math.floor(i / 6) * 100,
      );
      const file = recordingOf(extension, { times });
      const timeline = timelineOf([
        [0, 22500],
        [31500, 32000],
      ]);
      const packets = await soundIn(await cutOf(file, timeline));
      assertPlayed(packets);
      assertKept(await soundIn(file), packets, timeline, { place: PLACE });
      const kept = packets.filter(({ index }) => index >= 0);
      assert.equal(kept.at(-1).index, kept.length - 1);
      assert.ok(kept.at(-1).time > 22000);
    });

    test(`${kind} keeps the sound track of a short clip`, async () => {
      const file = recordingOf(extension, {
        times: steady(9).map((time) => time + 20000),
      });
      const timeline = timelineOf([[500, 1000]]);
      const packets = await soundIn(await cutOf(file, timeline));
      assert.ok(packets.every(({ index }) => index < 0));
      const { time, span } = packets.at(-1);
      assert.ok(Math.abs(time + span - 500) <= PLACE);
    });
  }
}

test('sound that is heard early stays inside by both times', async () => {
  const file = recordingOf('mp4', { preSkip: PRE_SKIP });
  assert.equal(await preSkipOf(file), PRE_SKIP);
  const source = await soundIn(file);
  for (const name of Object.keys(COPIES)) {
    const copy = await cutCopy(name, file, 'mp4', twentyCuts);
    assert.equal(await preSkipOf(copy), 0);
    const packets = await soundIn(copy);
    assertPlayed(packets);
    assertKept(source, packets, twentyCuts, { lead: LEAD });
    assertSilence(packets, twentyCuts, LEAD);
  }
});

const patched = async (file, change) => {
  const bytes = Buffer.from(await file.arrayBuffer());
  return new Blob([change(bytes) ?? bytes]);
};

const withEdit = (file, trim) =>
  patched(file, (bytes) => {
    const edts = Buffer.alloc(36);
    edts.writeUInt32BE(36, 0);
    edts.write('edts', 4);
    edts.writeUInt32BE(28, 8);
    edts.write('elst', 12);
    edts.writeUInt32BE(1, 20);
    edts.writeUInt32BE(DURATION, 24);
    edts.writeUInt32BE(trim, 28);
    edts.writeUInt32BE(65536, 32);
    const track = bytes.lastIndexOf('trak') - 4;
    const at = track + 8 + bytes.readUInt32BE(track + 8);
    for (const box of [bytes.indexOf('moov') - 4, track]) {
      bytes.writeUInt32BE(bytes.readUInt32BE(box) + edts.length, box);
    }
    return Buffer.concat([bytes.subarray(0, at), edts, bytes.subarray(at)]);
  });

const leadIn = async (file) => {
  const { audio } = await demuxFile(file, signal);
  return audio.sound.lead / 1000;
};

test('an edit list takes its trim from the early hearing', async () => {
  const file = recordingOf('mp4', { preSkip: PRE_SKIP });
  assert.equal(await leadIn(file), LEAD);
  const whole = await withEdit(file, PRE_SKIP);
  assert.equal(await leadIn(whole), 0);
  const half = await withEdit(file, PRE_SKIP / 2);
  assert.equal(await leadIn(half), LEAD / 2);
  const source = await soundIn(half);
  assert.equal(source[0].time, -LEAD / 2);
  for (const name of Object.keys(COPIES)) {
    const copy = await cutCopy(name, half, 'mp4', twentyCuts);
    const packets = await soundIn(copy);
    assertKept(source, packets, twentyCuts, { lead: LEAD / 2 });
    assert.equal(packets[0].index, 0);
  }
});

test('sound that an edit list hides is not copied', async () => {
  const file = await withEdit(recordingOf('mp4'), 48000);
  const source = await soundIn(file);
  assert.ok(source.some(({ time }) => time < -900));
  const timeline = timelineOf([
    [0, 1000],
    [2000, 3000],
  ]);
  for (const name of Object.keys(COPIES)) {
    const packets = await soundIn(await cutCopy(name, file, 'mp4', timeline));
    const kept = packets.filter(({ index }) => index >= 0);
    assert.ok(source[kept[0].index].time >= MEMORY);
    assertPlayed(packets);
  }
});

test('the larger of two delays in a WebM file counts', async () => {
  const file = recordingOf('webm', { preSkip: PRE_SKIP });
  assert.equal(await leadIn(file), LEAD);
  const delay = Buffer.from([0x56, 0xaa, 0x84]);
  const noDelay = await patched(file, (bytes) => {
    bytes.fill(0, bytes.indexOf(delay) + 3, bytes.indexOf(delay) + 7);
  });
  const noSkip = await patched(file, (bytes) => {
    bytes.writeUInt16LE(0, bytes.indexOf('OpusHead') + 10);
  });
  for (const changed of [noDelay, noSkip]) {
    assert.equal(await leadIn(changed), LEAD);
    const packets = await soundIn(
      await cutCopy('planRemux', changed, 'webm', twentyCuts),
    );
    assertKept(await soundIn(file), packets, twentyCuts, { lead: LEAD });
  }
});

for (const extension of ['mp4', 'webm']) {
  test(`speech packets in ${extension} keep more away from a cut`, async () => {
    const file = recordingOf(extension, { heads: { 60: [0x58] } });
    const source = await soundIn(file);
    for (const name of Object.keys(COPIES)) {
      const copy = await cutCopy(name, file, extension, twentyCuts);
      const packets = await soundIn(copy);
      assert.ok(packets.filter(({ index }) => index >= 0).length > 200);
      assertKept(source, packets, twentyCuts, { memory: MEMORY + HELD });
    }
  });

  test(`multistream sound of ${extension} are refused`, async () => {
    const file = await patched(recordingOf(extension), (bytes) => {
      const isMp4 = extension === 'mp4';
      const at = isMp4 ? bytes.indexOf('dOps') + 14 : 0;
      bytes[isMp4 ? at : bytes.indexOf('OpusHead') + 18] = 1;
    });
    for (const makePlan of Object.values(COPIES)) {
      await assert.rejects(
        makePlan(file, extension, twentyCuts, DURATION, signal),
      );
    }
  });
}

test('sound that is not Opus in WebM is refused', async () => {
  const file = await patched(recordingOf('webm'), (bytes) => {
    bytes.write('A_MPEG', bytes.indexOf('A_OPUS'));
  });
  for (const makePlan of Object.values(COPIES)) {
    await assert.rejects(makePlan(file, 'webm', twentyCuts, DURATION, signal));
  }
});

test('a codec without known silence can not be copied', () => {
  const times = steady(60);
  assert.equal(otherSound(times, 1).silence, null);
  assert.equal(aacSound(times, 21, { unit: 1, channels: 4 }).silence, null);
  for (const channels of [1, 2, 6]) {
    const [{ span }] = aacSound(times, 21, { unit: 1, channels }).silence;
    assert.equal(span, 21);
  }
});

test('sound times that go backwards are refused', async () => {
  const times = steady(400);
  times[200] = times[199] - 30;
  const file = recordingOf('webm', { times });
  for (const makePlan of Object.values(COPIES)) {
    await assert.rejects(makePlan(file, 'webm', twentyCuts, DURATION, signal));
  }
});

test('a hole moves the place of the sound and jitter does not', () => {
  const clockOf = (times) =>
    soundClock(
      times,
      times.map(() => HELD),
      1,
    );
  const close = (values, expected) =>
    values.forEach((value, i) => {
      assert.ok(Math.abs(value - expected[i]) < 1, `${value} at ${i}`);
    });
  const healthy = clockOf(steady(50).map((time, i) => time + lateBy(i)));
  close(healthy.placed, steady(50));
  const lagging = clockOf([0, 100, 200, 300, 310, 320]);
  assert.deepEqual(lagging.played, steady(6));
  close(lagging.placed, steady(6));
  const holed = [0, 60, 5000, 5060];
  const gap = clockOf(holed);
  assert.deepEqual(gap.played, steady(4));
  assert.deepEqual(gap.placed, holed);
  const small = steady(200).map((time, i) => time + Math.floor(i / 10) * 15);
  const { placed } = clockOf(small);
  placed.forEach((at, i) => {
    assert.ok(small[i] - at >= 0 && small[i] - at < HOLE);
  });
});

const layoutOf = (packets) =>
  packets.map(({ index, time, data }) => [data ? 'silence' : index, time]);

test('silence takes the place of packets over an edge', () => {
  const timeline = timelineOf([
    [0, 130],
    [200, 400],
  ]);
  assert.deepEqual(layoutOf(cut(steady(20), timeline)), [
    [0, 0],
    [1, 60],
    ['silence', 120],
    ['silence', 122.5],
    ['silence', 125],
    ['silence', 127.5],
    ['silence', 130],
    ['silence', 150],
    [4, 170],
    [5, 230],
    ['silence', 290],
    ['silence', 310],
  ]);
});

test('a packet stamped over the end of a range is not kept', () => {
  const times = steady(60);
  times[40] = 2405;
  const timeline = timelineOf([
    [0, 2465],
    [3000, 3300],
  ]);
  const kept = cut(times, timeline).filter(({ data }) => !data);
  assert.ok(!kept.some(({ index }) => index === 40));
  assert.ok(kept.some(({ index }) => index === 39));
});

test('a packet with a copy of the one before it needs both kept', () => {
  const times = steady(20);
  const packets = times.map(() => ({ span: HELD, isCelt: false }));
  const sound = opusSound(times, packets, { unit: 1 });
  const timeline = timelineOf([[300, 700]]);
  const kept = cutSound(sound, timeline, DURATION, 1);
  assert.equal(kept.find(({ data }) => !data).index, 7);
});

test('a packet is out if it is heard late after a seek', () => {
  const timeline = timelineOf([
    [0, 191],
    [1000, 1500],
  ]);
  const kept = cut(LATE_PACKETS, timeline).filter(({ data }) => !data);
  assert.ok(!kept.some(({ index }) => index === 2));
  assert.ok(kept.some(({ index }) => index === 1));
});

test('a packet is out if it was heard early after a seek', () => {
  const times = [0, 60, 90, 150, 240, 300, 360];
  const timeline = timelineOf([[200, 1000]]);
  const kept = cut(times, timeline).filter(({ data }) => !data);
  assert.equal(kept[0].index, 5);
});

test('a packet with data of earlier sound needs a second kept', () => {
  const times = steady(60);
  const packets = times.map((time, i) => ({
    span: HELD,
    isCelt: true,
    isExtended: i === 30,
  }));
  const sound = opusSound(times, packets, { unit: 1 });
  const indexes = (start) =>
    cutSound(sound, timelineOf([[start, 2400]]), DURATION, 1)
      .filter(({ data }) => !data)
      .map(({ index }) => index);
  assert.ok(!indexes(720).includes(30));
  assert.ok(indexes(720).includes(29) && indexes(720).includes(31));
  assert.ok(indexes(700).includes(30));
});

test('a skipped short packet leaves silence of its length', () => {
  const times = Array.from({ length: 50 }, (_, i) => i * 20);
  const packets = times.map((time, i) => ({
    span: 20,
    isCelt: true,
    isExtended: i === 20,
  }));
  const sound = opusSound(times, packets, { unit: 1 });
  const items = cutSound(sound, timelineOf([[100, 900]]), DURATION, 1);
  let end = 0;
  for (const { time, span } of items) {
    assert.ok(Math.abs(time - end) < 0.01, `a gap at ${end}`);
    end = time + span;
  }
  assert.ok(!items.some(({ index, data }) => index === 20 && !data));
});

const evenPictures = Array.from({ length: 20 }, (_, i) => ({
  time: i * 100000,
  type: 'key',
}));

const aacFile = (description, pictures = evenPictures) => {
  const chunks = [];
  const tracks = [
    { kind: 'video', codec: 'avc', width: 128, height: 72 },
    { kind: 'audio', codec: 'aac', sampleRate: 48000, channels: 2 },
  ];
  const muxer = createMuxer('mp4', tracks, 2000, (bytes) => {
    chunks.push(bytes);
  });
  const push = (kind, timestamp, duration, meta, type = 'key') => {
    const data = Uint8Array.of(0, 0, 0, 1, 0x65);
    const copyTo = (target) => target.set(data);
    const { length: byteLength } = data;
    const chunk = { type, timestamp, duration, byteLength, copyTo };
    muxer.push(kind, chunk, { decoderConfig: { description: meta } });
  };
  for (const { time, type } of pictures) {
    push('video', time, 100000, avcC, type);
  }
  for (let i = 0; i < 90; i++) {
    push('audio', Math.round((i * 1024000) / 48), 21333, description);
  }
  muxer.finish();
  return new Blob(chunks);
};

test('AAC with a rate of its own is not copied', async () => {
  const { signal } = new AbortController();
  const timeline = timelineOf([[0, 1000]]);
  const plan = (bytes) =>
    planRemux(aacFile(Uint8Array.from(bytes)), 'mp4', timeline, 2000, signal);
  await plan([0x11, 0x90]);
  await assert.rejects(plan([0x17, 0x80, 0x5d, 0xc0, 0x10]), {
    code: 'recording.error.soundLayout',
  });
});

const PICTURE_TICKS = 9000n;

test('two pictures with one time in two fragments are read', async () => {
  const { signal } = new AbortController();
  const file = aacFile(Uint8Array.of(0x11, 0x90));
  const bytes = Buffer.from(await file.arrayBuffer());
  const clocks = [];
  let at = bytes.indexOf('tfdt');
  while (at > 0) {
    clocks.push(at + 8);
    at = bytes.indexOf('tfdt', at + 4);
  }
  const second = clocks[4];
  const ticks = bytes.readBigUInt64BE(second);
  assert.ok(ticks > 0n);
  const plan = (step) => {
    bytes.writeBigUInt64BE(ticks - step, second);
    const timeline = timelineOf([[0, 1000]]);
    return planRemux(new Blob([bytes]), 'mp4', timeline, 2000, signal);
  };
  const copy = await plan(PICTURE_TICKS);
  const timesOf = async (blob) => {
    const { video } = await demuxFile(blob, signal);
    return video.samples.map(({ time }) => time);
  };
  const doubled = new Blob([bytes]);
  const times = await timesOf(doubled);
  const wanted = Array.from({ length: 20 }, (item, i) => i * 100000);
  wanted[2] = wanted[1] + 1000000 / 90000;
  for (const [i, time] of times.entries()) {
    assert.ok(Math.abs(time - wanted[i]) <= 1, `${time} for ${wanted[i]}`);
  }
  assert.equal(times.length, wanted.length);
  const chunks = [];
  const push = (part) => void chunks.push(part.slice());
  await copyRemux(doubled, copy, push, signal);
  const copied = await timesOf(new Blob(chunks));
  assert.deepEqual(copied, times.slice(0, 10));
  await assert.rejects(plan(PICTURE_TICKS + 1n));
});

const ROW = 12;

const withoutTime = async (file, trackId, index, count) => {
  const bytes = Buffer.from(await file.arrayBuffer());
  const runs = [];
  let at = bytes.indexOf('tfhd');
  while (at > 0) {
    const run = bytes.indexOf('trun', at) + 4;
    if (bytes.readUInt32BE(at + 8) === trackId) {
      runs.push({ clock: bytes.indexOf('tfdt', at) + 8, run });
    }
    at = bytes.indexOf('tfhd', run);
  }
  const { run } = runs[index];
  const end = run + 12 + bytes.readUInt32BE(run + 4) * ROW;
  let removed = 0;
  for (let row = end - count * ROW; row < end; row += ROW) {
    removed += bytes.readUInt32BE(row);
    bytes.writeUInt32BE(0, row);
  }
  const { clock } = runs[index + 1];
  const ticks = bytes.readBigUInt64BE(clock) - BigInt(removed);
  bytes.writeBigUInt64BE(ticks, clock);
  const moveClock = (step) => bytes.writeBigUInt64BE(ticks - step, clock);
  return { bytes, moveClock };
};

const areGrowing = (times) =>
  times.every((time, i) => i === 0 || time > times[i - 1]);

for (const count of [1, 2, 3]) {
  const name = `${count} without a length at the end of a fragment`;

  test(`pictures are read and copied: ${name}`, async () => {
    const { signal } = new AbortController();
    const pictures = [0, 100, 200, 300, 400, 500, 600, 700, 800, 900].map(
      (ms) => ({ time: ms * 1000, type: ms % 500 ? 'delta' : 'key' }),
    );
    const file = aacFile(Uint8Array.of(0x11, 0x90), pictures);
    const { bytes, moveClock } = await withoutTime(file, 1, 0, count);
    const blob = new Blob([bytes]);
    const { video } = await demuxFile(blob, signal);
    const times = video.samples.map(({ time }) => time);
    assert.equal(times.length, pictures.length);
    assert.ok(areGrowing(times), times.join());
    const timeline = timelineOf([[0, 800]]);
    const plan = await planRemux(blob, 'mp4', timeline, 2000, signal);
    const chunks = [];
    const push = async (chunk) => void chunks.push(chunk);
    await copyRemux(blob, plan, push, signal);
    const copy = await demuxFile(new Blob(chunks), signal);
    assert.ok(areGrowing(copy.video.samples.map(({ time }) => time)));
    moveClock(BigInt(count));
    await assert.rejects(demuxFile(new Blob([bytes]), signal));
  });

  test(`the waveform reads sound: ${name}`, async () => {
    const file = aacFile(Uint8Array.of(0x11, 0x90));
    const { bytes, moveClock } = await withoutTime(file, 2, 1, count);
    const timesOf = async () => {
      const { samples } = await mp4AudioOf(new Blob([bytes]));
      const times = [];
      for await (const { timestamp } of samples) times.push(timestamp);
      return times;
    };
    const times = await timesOf();
    assert.equal(times.length, 90);
    assert.ok(areGrowing(times), times.join());
    moveClock(BigInt(count));
    assert.equal(areGrowing(await timesOf()), false);
  });
}

test('a cut between two pictures with one time is copied', async () => {
  const { signal } = new AbortController();
  const pictures = [
    { time: 0, type: 'key' },
    { time: 500000, type: 'delta' },
    { time: 1000433, type: 'delta' },
    { time: 1000444, type: 'key' },
    { time: 1500000, type: 'delta' },
  ];
  const file = aacFile(Uint8Array.of(0x11, 0x90), pictures);
  const cases = [
    [[[0, 1000]], [0, 500, 1000]],
    [[[1000, 2000]], [0, 500]],
  ];
  for (const [ranges, wanted] of cases) {
    const timeline = timelineOf(ranges);
    const plan = await planRemux(file, 'mp4', timeline, 2000, signal);
    assert.deepEqual(plan.timeline, timeline);
    const { video } = await demuxFile(await copyOf(file, plan), signal);
    const times = video.samples.map(({ time }) => time / 1000);
    assert.equal(times.length, wanted.length);
    for (const [i, time] of times.entries()) {
      assert.ok(Math.abs(time - wanted[i]) < 1, `${time} for ${wanted[i]}`);
    }
  }
});

const TRUN_ROWS = 16;
const TRUN_ROW = 12;

test('a packet of sound without a length is read and copied', async () => {
  const times = steady(60);
  const whole = recordingOf('mp4', { times, duration: 3600 });
  const bytes = Buffer.from(await whole.arrayBuffer());
  let at = 0;
  for (let i = 0; i < 4; i++) at = bytes.indexOf('trun', at + 1);
  const count = bytes.readUInt32BE(at + 8);
  const last = at + TRUN_ROWS + (count - 1) * TRUN_ROW;
  assert.equal(bytes.readUInt32BE(last), (HELD * 48000) / 1000);
  bytes.writeUInt32BE(0, last);
  for (const name of ['tfdt', 'tfdt']) at = bytes.indexOf(name, at + 1);
  const clock = bytes.readBigUInt64BE(at + 8);
  bytes.writeBigUInt64BE(clock - BigInt((HELD * 48000) / 1000), at + 8);
  const file = new Blob([bytes]);
  const { audio } = await demuxFile(file, signal);
  assert.equal(audio.samples.length, times.length);
  const { samples } = await mp4AudioOf(file, readerOf(file, signal));
  const heard = [];
  for await (const { timestamp } of samples) heard.push(timestamp);
  assert.equal(heard.length, times.length);
  const timeline = timelineOf([[500, 3000]]);
  for (const name of Object.keys(COPIES)) {
    const packets = await soundIn(
      await cutCopy(name, file, 'mp4', timeline, 3600),
    );
    assertPlayed(packets);
  }
});

const asLive = async (file) => {
  const bytes = Buffer.from(await file.arrayBuffer());
  const first = bytes.indexOf(Buffer.of(0x1f, 0x43, 0xb6, 0x75));
  const parts = [bytes.subarray(0, first)];
  for (let at = first; at >= 0;) {
    const next = bytes.indexOf(Buffer.of(0x1f, 0x43, 0xb6, 0x75), at + 4);
    const cues = bytes.indexOf(Buffer.of(0x1c, 0x53, 0xbb, 0x6b), at + 4);
    const end = [next, cues, bytes.length].find((edge) => edge > 0);
    const clock = bytes.indexOf(0xe7, at + 4);
    const open = Buffer.of(0x1f, 0x43, 0xb6, 0x75, 0xff);
    parts.push(open, bytes.subarray(clock, end));
    at = next;
  }
  return Buffer.concat(parts);
};

test('a WebM file that ends inside a block is read up to it', async () => {
  const times = steady(60);
  const whole = recordingOf('webm', { times, duration: 3600 });
  const bytes = await asLive(whole);
  const { audio, video } = await demuxFile(new Blob([bytes]), signal);
  assert.equal(audio.samples.length, times.length);
  const [at] = [...audio.samples, ...video.samples]
    .map((sample) => sample.at)
    .sort((a, b) => b - a);
  const timeline = timelineOf([[500, 3000]]);
  for (let size = at - 8; size < bytes.length; size++) {
    const torn = new Blob([bytes.subarray(0, size)]);
    const media = await demuxFile(torn, signal);
    const count = media.audio.samples.length + media.video.samples.length;
    const all = audio.samples.length + video.samples.length;
    assert.ok(count >= all - 2 && count < all, `${count} of ${all}`);
    const { samples } = await webmAudioOf(torn, readerOf(torn, signal));
    const heard = [];
    for await (const { timestamp } of samples) heard.push(timestamp);
    assert.equal(heard.length, media.audio.samples.length);
    for (const name of Object.keys(COPIES)) {
      const copy = await cutCopy(name, torn, 'webm', timeline, 3600);
      assertPlayed(await soundIn(copy));
    }
  }
  const broken = Buffer.concat([bytes, Buffer.alloc(5 * 1024 * 1024)]);
  await assert.rejects(demuxFile(new Blob([broken]), signal));
});

const readersOf = (file) => {
  const timeline = timelineOf([[500, 3000]]);
  const heardIn = async () => {
    const { samples } = await webmAudioOf(file, readerOf(file, signal));
    const heard = [];
    for await (const { timestamp } of samples) heard.push(timestamp);
    return heard.length;
  };
  return [
    () => demuxFile(file, signal),
    () => planRemux(file, 'webm', timeline, 3600, signal),
    heardIn,
  ];
};

const SIZE_AT = 1;

const asOpen = async (file) => {
  const bytes = Buffer.from(await file.arrayBuffer());
  const at = bytes.indexOf(Buffer.of(0x18, 0x53, 0x80, 0x67)) + 4;
  const length = Math.clz32(bytes[at]) - 23;
  bytes.fill(0xff, at, at + length);
  bytes[at] = 0xff >> (length - 1);
  return bytes;
};

test('damage inside a WebM file is not its end', async () => {
  const whole = recordingOf('webm', { times: steady(60), duration: 3600 });
  const live = await asLive(whole);
  const known = await asOpen(whole);
  for (const bytes of [live, known]) {
    const { video } = await demuxFile(new Blob([bytes]), signal);
    const middle = video.samples.find(({ time }) => time > 1200000);
    const block = middle.at - 6;
    assert.equal(bytes[block], 0xa3);
    const damages = [
      [0, 0x00],
      [0, 0x1f],
      [SIZE_AT, 0x00],
      [SIZE_AT, 0x10],
    ];
    for (const [at, value] of damages) {
      const broken = Buffer.from(bytes);
      broken[block + at] = value;
      for (const read of readersOf(new Blob([broken]))) {
        await assert.rejects(read, `${value} at ${at}`);
      }
    }
    const unknown = Buffer.from(bytes);
    unknown.set([0xa4, 0xfe], video.samples.at(-1).at - 6);
    for (const read of readersOf(new Blob([unknown]))) {
      await assert.rejects(read, 'an unknown element past the end');
    }
  }
});

test('the whole blocks of a last cluster that is torn are read', async () => {
  const times = steady(60);
  const whole = recordingOf('webm', { times, duration: 3600 });
  const known = await asOpen(whole);
  const { audio, video } = await demuxFile(new Blob([known]), signal);
  const samples = [...audio.samples, ...video.samples];
  const last = Math.max(...samples.map(({ at }) => at));
  for (const size of [last, last + 1, last - 1]) {
    const torn = new Blob([known.subarray(0, size)]);
    const [read, plan, hear] = readersOf(torn);
    const media = await read();
    const count = media.audio.samples.length + media.video.samples.length;
    assert.ok(count >= samples.length - 2, `${count} of ${samples.length}`);
    assert.equal(await hear(), media.audio.samples.length);
    const copy = await copyOf(torn, await plan());
    assertPlayed(await soundIn(copy));
  }
});

const CLUSTER_HEAD = Buffer.of(0x1f, 0x43, 0xb6, 0x75);

test('a WebM file that ends inside its first cluster is read', async () => {
  const times = steady(60).map((time) => time + 10);
  const whole = recordingOf('webm', { times, duration: 3600 });
  for (const make of [asLive, asOpen]) {
    const bytes = await make(whole);
    const first = bytes.indexOf(CLUSTER_HEAD);
    const second = bytes.indexOf(CLUSTER_HEAD, first + 1);
    const torn = new Blob([bytes.subarray(0, second - 3)]);
    const [read, , hear] = readersOf(torn);
    const { audio, video } = await read();
    assert.ok(video.samples.length >= 13, `${video.samples.length}`);
    assert.ok(audio.samples.length >= 7, `${audio.samples.length}`);
    assert.equal(await hear(), audio.samples.length);
  }
});

const EMPTY_TAILS = [1, 2, 13, 4096, 4000000];

test('empty bytes after the last block are the end of a WebM', async () => {
  const times = steady(60);
  const whole = recordingOf('webm', { times, duration: 3600 });
  for (const make of [asLive, asOpen]) {
    const bytes = await make(whole);
    const { audio, video } = await demuxFile(new Blob([bytes]), signal);
    for (const start of [[], [0xa3], [0x1f, 0x43, 0xb6, 0x75]]) {
      for (const size of EMPTY_TAILS) {
        const tail = Buffer.alloc(size);
        const file = new Blob([bytes, Uint8Array.from(start), tail]);
        const [read, plan, hear] = readersOf(file);
        const media = await read();
        assert.equal(media.video.samples.length, video.samples.length);
        assert.equal(media.audio.samples.length, audio.samples.length);
        assert.equal(await hear(), audio.samples.length);
        assertPlayed(await soundIn(await copyOf(file, await plan())));
      }
    }
    const rest = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 7]);
    for (const read of readersOf(new Blob([bytes, rest]))) {
      await assert.rejects(read, 'a tail that is not empty');
    }
  }
});

const COPY_HASH =
  '3d7576c0b9ecf55915f10e64329c089963caed65e7a06b3134a7ff356bacf412';

test('a WebM copy has the same bytes every time', async () => {
  const file = recordingOf('webm', { times: steady(60), duration: 3600 });
  const timeline = timelineOf([
    [0, 1000],
    [2000, 3600],
  ]);
  const copy = await cutCopy('planRemux', file, 'webm', timeline, 3600);
  const bytes = new Uint8Array(await copy.arrayBuffer());
  const hash = createHash('sha256').update(bytes).digest('hex');
  assert.equal(hash, COPY_HASH);
});

test('a long WebM copy keeps every picture and packet', async () => {
  const duration = 60000;
  const times = steady(1000);
  const file = recordingOf('webm', { times, duration });
  const timeline = timelineOf([
    [0, 20000],
    [40000, 60000],
  ]);
  const copy = await cutCopy('planRemux', file, 'webm', timeline, duration);
  const { video, audio } = await demuxFile(copy, signal);
  assert.equal(video.samples.length, 1200);
  const bytes = new Uint8Array(await copy.arrayBuffer());
  const shown = video.samples.map(({ at }) => bytes[at + 4]);
  const wanted = Array.from(
    { length: 1200 },
    (_, i) => i + (i < 600 ? 0 : 600),
  );
  assert.deepEqual(
    shown,
    wanted.map((index) => index % 256),
  );
  assert.ok(audio.samples.length >= 666);
  assertPlayed(await soundIn(copy));
});

test('a range shorter than a packet still has sound', () => {
  const times = steady(20);
  const sound = aacSound(times, 21, { unit: 1, channels: 2 });
  const packets = cutSound(sound, timelineOf([[500, 505]]), DURATION, 1);
  assert.equal(packets.length, 1);
  assert.ok(packets[0].data);
});

test('the part of a packet that is kept is known to a sample', () => {
  const times = [0, 60, 620, 680];
  const packets = packetsOf(times.map(() => HELD));
  const sound = opusSound(times, packets, { unit: 1, lead: 10 });
  const range = { start: 30, end: 650, isLast: false };
  const kept = times.map((time, i) => keptOf(sound, i, range));
  assert.deepEqual(kept[0], { from: 40, to: 60 });
  assert.deepEqual(kept[1], { from: 0, to: 60 });
  assert.deepEqual(kept[2], { from: 0, to: 30 });
  assert.ok(kept[3].to < 0);
  const gate = gateOf(sound, range, 1);
  assert.deepEqual(gate, { open: 30, close: 650 - 10 - 500 });
  assert.equal(gateOf(null, range, 1).close, 650 - LEAD);
});

test('sound after a hole that crosses the end is not let through', () => {
  const before = steady(234);
  const times = [...before, ...steady(50).map((time) => time + 16040)];
  const sound = opusSound(times, packetsOf(times.map(() => HELD)), { unit: 1 });
  const range = { start: 10000, end: 15000, isLast: false };
  assert.deepEqual(gateOf(sound, range, 1), { open: 10000, close: 14040 });
  const later = gateOf(sound, { ...range, end: 16070 }, 1);
  assert.equal(later.close, 14070);
});

test('no packet that can be heard before the end is let through', () => {
  const times = [0, 60, 120, 180, 240, 0, 60, 120];
  const sound = opusSound(times, packetsOf(times.map(() => HELD)), { unit: 1 });
  const range = { start: 0, end: 250, isLast: false };
  assert.deepEqual(gateOf(sound, range, 1), { open: 0, close: 0 });
});

test('silence for a claimed length of weeks is refused', () => {
  const weeks = 14 * 24 * 3600000;
  const times = steady(20);
  const sound = opusSound(times, packetsOf(times.map(() => HELD)), { unit: 1 });
  const timeline = timelineOf([[0, weeks]]);
  assert.throws(() => cutSound(sound, timeline, weeks, 1), {
    code: 'recording.error.soundLayout',
  });
});

test('a slow clock of the sound makes no silence', () => {
  const times = steady(20000).map((time) => time * 1.00005);
  const packets = cut(times, timelineOf([[0, 1200000]]), 1200000);
  assert.ok(packets.length > 19990);
  assert.ok(packets.every(({ data }) => !data));
});

test('sound that starts late stays in its place', () => {
  const times = steady(10).map((time) => time + 600);
  const packets = cut(times, timelineOf([[0, 800]]));
  const sound = packets.filter(({ data }) => !data);
  assert.deepEqual(layoutOf(sound), [
    [0, 600],
    [1, 660],
    [2, 720],
  ]);
  assert.equal(packets[0].time, 0);
});

test('a block with a huge time makes no endless silence', () => {
  const times = steady(10).concat(1e12);
  const packets = cut(times, timelineOf([[0, 1000]]), 1000);
  assert.ok(packets.length < 20);
});

test('the last range keeps the sound to the end of the source', () => {
  const packets = cut(steady(10), timelineOf([[300, 600]]), 600);
  assert.equal(packets.at(-1).index, 9);
});
