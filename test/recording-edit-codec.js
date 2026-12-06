'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  open,
  fixture,
  inspect,
  toneDetector,
  assertMedia,
} = require('./recording-edit-fixture.js');

test(
  'WebCodecs saves the exact kept length faster than playback',
  {
    timeout: 90000,
  },
  async (t) => {
    const run = await open(t);
    for (const extension of ['mp4', 'webm']) {
      await t.test(extension, async (t) => {
        const result = await run(`
        const { editFormatOf } = await import('/recording-edit-render.js');
        const { codecEdit } = await import('/recording-edit-codec.js');
        const logic = await import('/recording-edit-logic.js');
        const { readPart, PartPlayer } =
          await import('/recording-edit-media.js');
        const { FORMATS } = await import('/recorder.js');
        const format = editFormatOf(true, FORMATS.filter(
          item => item.extension === ${JSON.stringify(extension)},
        ));
        if (!format) return null;
        const signal = new AbortController().signal;
        const blob = await (${fixture})(format.mime);
        const source = async () => blob;
        const player = new PartPlayer(document.createElement('video'), source);
        const part = await readPart(player, { index: 0 }, signal);
        player.clear();
        const parts = logic.partsOf([part]);
        const cuts = [{ start: 1110, end: 1910 }, { start: 2460, end: 3260 }];
        const draft = { start: 300, end: 4020, cuts };
        const timeline = logic.timelineOf(part.duration, draft);
        if (timeline.error) throw new Error(timeline.error);
        const chunks = [];
        const started = performance.now();
        const saved = await codecEdit({
          parts, timeline, source, signal, format,
          write: async chunk => chunks.push(chunk),
        });
        if (!saved) return null;
        const elapsed = performance.now() - started;
        const output = new Blob(chunks, { type: saved.mime });
        const media = await (${inspect})(output, false, ${toneDetector});
        return { ...media, elapsed, poster: saved.poster?.size ?? 0 };
      `);
        if (!result) return void t.skip('WebCodecs encoder unavailable');
        assertMedia(t, result, 2.12, [0.81, 1.36]);
        assert.ok(Math.abs(result.duration - 2.12) < 0.002, result.duration);
        assert.ok(result.elapsed < 2120, `${result.elapsed} ms`);
        assert.ok(result.poster > 0);
      });
    }
  },
);

test(
  'smart cut copies whole GOPs and keeps the exact kept length',
  {
    timeout: 90000,
  },
  async (t) => {
    const run = await open(t);
    for (const extension of ['mp4', 'webm']) {
      await t.test(extension, async (t) => {
        const result = await run(`
        const { editFormatOf } = await import('/recording-edit-render.js');
        const { smartRemux } = await import('/recording-smart-cut.js');
        const { copyRemux } = await import('/recording-remux.js');
        const logic = await import('/recording-edit-logic.js');
        const { readPart, PartPlayer } =
          await import('/recording-edit-media.js');
        const { FORMATS } = await import('/recorder.js');
        const format = editFormatOf(true, FORMATS.filter(
          item => item.extension === ${JSON.stringify(extension)},
        ));
        if (!format || !globalThis.VideoEncoder) return null;
        const signal = new AbortController().signal;
        const blob = await (${fixture})(format.mime, false, false, 500);
        const source = async () => blob;
        const player = new PartPlayer(document.createElement('video'), source);
        const part = await readPart(player, { index: 0 }, signal);
        player.clear();
        const cuts = [{ start: 1110, end: 1910 }, { start: 2460, end: 3260 }];
        const draft = { start: 300, end: 4020, cuts };
        const timeline = logic.timelineOf(part.duration, draft);
        if (timeline.error) throw new Error(timeline.error);
        const plan = await smartRemux(
          blob, format.extension, timeline, part.duration, signal,
        );
        const chunks = [];
        await copyRemux(blob, plan, async chunk => {
          chunks.push(chunk.slice());
        }, signal);
        const output = new Blob(chunks, { type: format.mime });
        const media = await (${inspect})(output, false, ${toneDetector});
        return { ...media, size: output.size, planned: plan.size };
      `);
        if (!result) return void t.skip('WebCodecs encoder unavailable');
        assert.equal(result.size, result.planned);
        assertMedia(t, result, 2.12, [0.81, 1.36]);
        assert.ok(Math.abs(result.duration - 2.12) < 0.002, result.duration);
      });
    }
  },
);
