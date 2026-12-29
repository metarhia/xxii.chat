'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {
  planRemux,
  copyRemux,
} = require('../application/static/recording-remux.js');

const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', ...args]);
const hasFFmpeg = ['ffmpeg', 'ffprobe'].every(
  (name) => !spawnSync(name, ['-version']).error,
);
const skip = hasFFmpeg ? false : 'Requires FFmpeg and ffprobe';
const RATE = 48000;
const WINDOW = 960;
const GAP_MS = 100;
const PLACE_MS = 12;
const EDGE_MS = 100;

const packets = (file) =>
  JSON.parse(
    execFileSync('ffprobe', [
      '-v',
      'error',
      '-show_packets',
      '-show_data_hash',
      'sha256',
      '-show_entries',
      'packet=stream_index,data_hash,pts_time,duration_time',
      '-of',
      'json',
      file,
    ]),
  ).packets;

const folderOf = async (t) => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'xxii-remux-'));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  return folder;
};

const cutFile = async (input, kept, duration) => {
  const file = new Blob([await fs.readFile(input)]);
  const { signal } = new AbortController();
  const extension = path.extname(input).slice(1);
  const wanted = { kept };
  const plan = await planRemux(file, extension, wanted, duration, signal);
  const chunks = [];
  await copyRemux(file, plan, (bytes) => chunks.push(bytes), signal);
  const output = path.join(path.dirname(input), `cut-${path.basename(input)}`);
  await fs.writeFile(output, Buffer.concat(chunks));
  ffmpeg('-xerror', '-i', output, '-f', 'null', '-');
  return { output, kept: plan.timeline.kept };
};

const assertSound = (before, after, kept) => {
  const [join] = kept.slice(1);
  const last = kept.at(-1);
  const total = last.output + last.end - last.start;
  const source = new Map(before.map((item) => [item.data_hash, item]));
  const gap = 1000 * before[1].pts_time - 1000 * before[0].pts_time;
  const lag = gap > GAP_MS ? gap : 0;
  let sound = 0;
  for (const { data_hash: hash, pts_time: seconds } of after) {
    const time = seconds * 1000;
    const packet = source.get(hash);
    const range = time < join.output ? kept[0] : join;
    if (packet) {
      const place = time - range.output + range.start;
      const error = Math.abs(place - packet.pts_time * 1000);
      assert.ok(error <= PLACE_MS, `${error} ms at ${time}`);
      sound += packet.duration_time * 1000;
      continue;
    }
    const isJoin = Math.abs(time - join.output) <= EDGE_MS + lag;
    const isGap = time <= lag;
    const isEnd = total - time <= EDGE_MS;
    assert.ok(isJoin || isGap || isEnd, `silence at ${time}`);
  }
  assert.ok(total - sound <= 2 * EDGE_MS + 2 * lag, `${total - sound} ms`);
};

const levelsOf = (file, pitch) => {
  const args = ['-i', file, '-f', 'f32le', '-ac', '1', '-ar', `${RATE}`, '-'];
  const { buffer, byteOffset, length } = execFileSync(
    'ffmpeg',
    ['-v', 'error', ...args],
    { maxBuffer: 1 << 26 },
  );
  const samples = new Float32Array(
    buffer.slice(byteOffset, byteOffset + length),
  );
  const levels = [];
  for (let at = 0; at + WINDOW <= samples.length; at += WINDOW / 4) {
    let x = 0;
    let y = 0;
    for (let i = 0; i < WINDOW; i++) {
      const phase = (2 * Math.PI * pitch * i) / RATE;
      const weight = 1 - Math.cos((2 * Math.PI * i) / WINDOW);
      x += samples[at + i] * weight * Math.cos(phase);
      y += samples[at + i] * weight * Math.sin(phase);
    }
    const time = ((at + WINDOW / 2) * 1000) / RATE;
    levels.push([time, (2 * Math.hypot(x, y)) / WINDOW]);
  }
  return levels;
};

test('AAC sound keeps its place and nothing of a cut', { skip }, async (t) => {
  const folder = await folderOf(t);
  for (const channels of [1, 2]) {
    await t.test(`${channels} channels`, async () => {
      const input = path.join(folder, `aac-${channels}.mp4`);
      const pitch = 'if(between(t,2,4),3000,if(lt(t,5),500,1000))';
      ffmpeg(
        ...['-f', 'lavfi', '-i', 'testsrc2=size=64x48:rate=10'],
        ...['-f', 'lavfi', '-i', `aevalsrc='sin(2*PI*t*${pitch})':s=48000`],
        ...['-t', '8', '-c:v', 'libx264', '-g', '10', '-sc_threshold', '0'],
        ...['-c:a', 'aac', '-ac', `${channels}`, input],
      );
      const wanted = [
        { start: 0, end: 2000 },
        { start: 4000, end: 7000 },
      ];
      const { output, kept } = await cutFile(input, wanted, 8000);
      assert.deepEqual(
        kept.map(({ start, end }) => [start, end]),
        [
          [0, 2000],
          [4000, 7000],
        ],
      );
      const full = Math.max(...levelsOf(input, 3000).map(([, v]) => v));
      const rest = Math.max(...levelsOf(output, 3000).map(([, v]) => v));
      assert.ok(rest < full / 300, `${rest} of ${full}`);
      const isSteady = (time, from, to) => time >= from && time <= to;
      for (const [time, level] of levelsOf(output, 500)) {
        const isBefore = isSteady(time, 50, 2000 - EDGE_MS);
        const isAfter = isSteady(time, 2000 + EDGE_MS, 2950);
        if (isBefore || isAfter) assert.ok(level > full / 2, `${time}`);
      }
      const changed = levelsOf(output, 1000).find(([, v]) => v > full / 2);
      assert.ok(Math.abs(changed[0] - 3000) <= PLACE_MS + 5, `${changed[0]}`);
    });
  }
});

test('middle cuts preserve encoded packets', { skip }, async (t) => {
  const folder = await folderOf(t);
  const mp4 = path.join(folder, 'source.mp4');
  ffmpeg(
    '-f',
    'lavfi',
    '-i',
    'testsrc2=size=64x48:rate=10',
    '-f',
    'lavfi',
    '-i',
    'sine=sample_rate=48000',
    '-t',
    '8',
    '-c:v',
    'libx264',
    '-g',
    '20',
    '-sc_threshold',
    '0',
    '-c:a',
    'aac',
    mp4,
  );
  const fragmented = path.join(folder, 'fragmented.mp4');
  ffmpeg(
    '-i',
    mp4,
    '-c',
    'copy',
    '-movflags',
    '+frag_keyframe+empty_moov+default_base_moof',
    fragmented,
  );
  const webm = path.join(folder, 'source.webm');
  ffmpeg('-i', mp4, '-c:v', 'libvpx', '-g', '20', '-c:a', 'libopus', webm);
  for (const input of [mp4, fragmented, webm]) {
    await t.test(path.basename(input), async () => {
      const wanted = [
        { start: 0, end: 3100 },
        { start: 4900, end: 8000 },
      ];
      const { output, kept } = await cutFile(input, wanted, 8000);
      assert.equal(kept.length, 2);
      assert.ok(kept[0].end <= 3100);
      assert.ok(kept[1].start >= 4900);
      const [before, after] = [packets(input), packets(output)];
      const of = (items, stream) =>
        items.filter((item) => item.stream_index === stream);
      const hashes = of(before, 0).map((item) => item.data_hash);
      const pictures = of(after, 0);
      assert.ok(pictures.length && pictures.length < hashes.length);
      let at = 0;
      for (const { data_hash: hash } of pictures) {
        at = hashes.indexOf(hash, at) + 1;
        assert.ok(at > 0);
      }
      assertSound(of(before, 1), of(after, 1), kept);
    });
  }
});
