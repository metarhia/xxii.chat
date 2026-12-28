'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const {
  open,
  fixture,
  inspect,
  leadOf,
  tonesOf,
  removedOf,
  spansOf,
  EDGE_CUTS,
  REMOVED_LEVEL,
  PLACE,
} = require('./recording-edit-fixture.js');

const TONES = path.join(__dirname, 'fixtures', 'tones.aac');
const MIME = 'video/mp4;codecs=avc1.640028,mp4a.40.2';
const KEYS_MS = 400;
const DURATION = 4200;
const FRAME_MS = 1024 / 48;
const QUIET_MS = 2 * FRAME_MS + PLACE;
const PLAYED_MS = 30;
const SYNC_MS = 100;

const saveScript = (sound, cuts, speed, save) => `
  const logic = await import('/recording-edit-logic.js');
  const { readPart, PartPlayer } = await import('/recording-edit-media.js');
  const { editFormatOf, renderEdit } =
    await import('/recording-edit-render.js');
  const { codecEdit } = await import('/recording-edit-codec.js');
  const { planRemux, copyRemux } = await import('/recording-remux.js');
  const { smartRemux } = await import('/recording-smart-cut.js');
  const { FORMATS } = await import('/recorder.js');
  const sound = ${JSON.stringify(sound)};
  if (!globalThis.VideoEncoder) return null;
  const blob = await (${fixture})(
    ${JSON.stringify(MIME)}, false, false, ${KEYS_MS}, sound,
  );
  const signal = new AbortController().signal;
  const source = async () => blob;
  const player = new PartPlayer(document.createElement('video'), source);
  const part = await readPart(player, { index: 0 }, signal);
  player.clear();
  const draft = { start: 0, end: part.duration, cuts: ${JSON.stringify(cuts)} };
  const timeline = logic.timelineOf(part.duration, draft);
  if (timeline.error) throw new Error(timeline.error);
  timeline.duration = Math.round(timeline.duration / ${speed});
  const chunks = [];
  const write = async (chunk) => void chunks.push(chunk.slice());
  const copy = async (planOf) => {
    const plan = await planOf(blob, 'mp4', timeline, part.duration, signal);
    await copyRemux(blob, plan, write, signal);
    return { mime: blob.type, kept: plan.timeline.kept };
  };
  const encode = (edit) => {
    const formats = FORMATS.filter(({ extension }) => extension === 'mp4');
    const format = editFormatOf(true, formats);
    return edit({
      parts: logic.partsOf([part]), timeline, source, signal, format,
      options: { speed: ${speed} }, write,
    });
  };
  const saved = await ${save};
  const output = new Blob(chunks, { type: saved.mime });
  return {
    duration: part.duration,
    kept: saved.kept,
    lead: await (${leadOf})(output),
    tones: await (${tonesOf})(output),
    removed: await (${removedOf})(output),
    frames: (await (${inspect})(output, true)).frames,
  };
`;

const EDGES = {
  cuts: EDGE_CUTS.even,
  spans: [
    { pitch: 8, color: '100', start: 0, end: 1110 },
    { pitch: 16, color: '001', start: 1110, end: 1660 },
    { pitch: 24, color: '101', start: 1660, end: 2600 },
  ],
};

const KEYS = {
  cuts: [
    { start: 800, end: 2000 },
    { start: 2400, end: 3600 },
  ],
  spans: [
    { pitch: 8, color: '100', start: 0, end: 800 },
    { pitch: 16, color: '001', start: 800, end: 1200 },
    { pitch: 24, color: '101', start: 1200, end: 1800 },
  ],
};

const WAYS = [
  { name: 'lossless copy', save: 'copy(planRemux)', edit: KEYS },
  { name: 'smart cut', save: 'copy(smartRemux)', edit: EDGES },
  { name: 'encoding', save: 'encode(codecEdit)', edit: EDGES },
  { name: 'encoding at 2', save: 'encode(codecEdit)', edit: EDGES, speed: 2 },
  { name: 'playing', save: 'encode(renderEdit)', edit: EDGES, isPlayed: true },
];

test('a recording with AAC is edited', { timeout: 120000 }, async (t) => {
  const run = await open(t);
  const aac = fs.readFileSync(TONES).toString('base64');
  const times = [0, 1.11, 1.91, 2.46, 3.26];
  for (const { name, save, edit, speed = 1, isPlayed } of WAYS) {
    await t.test(name, async (t) => {
      const sound = { aac, times };
      const result = await run(saveScript(sound, edit.cuts, speed, save));
      if (!result) return void t.skip('WebCodecs encoder unavailable');
      const { duration, removed, frames } = result;
      const lead = isPlayed ? result.lead * 1000 : 0;
      const spans = spansOf(result.tones);
      t.diagnostic(JSON.stringify({ duration, removed, lead, spans }));
      assert.ok(Math.abs(duration - DURATION) <= FRAME_MS, `${duration} ms`);
      assert.ok(removed < REMOVED_LEVEL, `${removed} of a removed tone`);
      const pitches = edit.spans.map(({ pitch }) => pitch);
      assert.deepEqual(
        spans.map(({ pitch }) => pitch),
        pitches,
      );
      const late = isPlayed ? PLAYED_MS : 0;
      for (const [i, { color, start, end }] of edit.spans.entries()) {
        const from = spans[i].start + lead - start / speed;
        const to = spans[i].end + lead - end / speed;
        const text = `${from} ms and ${to} ms at ${start}`;
        assert.ok(from >= -PLACE - late && from <= QUIET_MS + late, text);
        assert.ok(to >= -QUIET_MS - late && to <= PLACE + late, text);
        const [seen] = frames.find(([, marker]) => marker === color);
        const ahead = seen * 1000 - spans[i].start - lead;
        const isTogether = Math.abs(ahead) <= SYNC_MS;
        assert.ok(isTogether, `sound ${ahead} ms ahead at ${start}`);
      }
    });
  }
});
