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
const packets = (file) =>
  JSON.parse(
    execFileSync('ffprobe', [
      '-v',
      'error',
      '-show_packets',
      '-show_data_hash',
      'sha256',
      '-show_entries',
      'packet=stream_index,data_hash',
      '-of',
      'json',
      file,
    ]),
  ).packets;

test('middle cuts preserve encoded audio and video packets', async (t) => {
  if (
    spawnSync('ffmpeg', ['-version']).error ||
    spawnSync('ffprobe', ['-version']).error
  ) {
    t.skip('Requires FFmpeg and ffprobe');
    return;
  }
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'xxii-remux-'));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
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
      const file = new Blob([await fs.readFile(input)]);
      const signal = new AbortController().signal;
      const wanted = {
        kept: [
          { start: 0, end: 3100 },
          { start: 4900, end: 8000 },
        ],
      };
      const plan = await planRemux(
        file,
        path.extname(input).slice(1),
        wanted,
        8000,
        signal,
      );
      assert.equal(plan.timeline.kept.length, 2);
      assert.ok(plan.timeline.kept[0].end <= 3100);
      assert.ok(plan.timeline.kept[1].start >= 4900);
      const chunks = [];
      await copyRemux(file, plan, (bytes) => chunks.push(bytes), signal);
      const output = path.join(folder, `cut-${path.basename(input)}`);
      await fs.writeFile(output, Buffer.concat(chunks));
      ffmpeg('-xerror', '-i', output, '-f', 'null', '-');
      const before = packets(input);
      const after = packets(output);
      for (const stream of [0, 1]) {
        const hashes = (items) =>
          items
            .filter((p) => p.stream_index === stream)
            .map((p) => p.data_hash);
        const source = hashes(before);
        const kept = hashes(after);
        assert.ok(kept.length && kept.length < source.length);
        let at = 0;
        for (const hash of kept) {
          at = source.indexOf(hash, at);
          assert.ok(at >= 0);
          at++;
        }
      }
    });
  }
});
