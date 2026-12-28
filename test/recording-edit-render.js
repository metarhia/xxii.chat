'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  open,
  fixture,
  inspect,
  tonesOf,
  assertMedia,
  spansOf,
  editEdges,
  leadFor,
  leadOf,
  PLACE,
  REMOVED_LEVEL,
} = require('./recording-edit-fixture.js');

const START = 100;

const onSound = async (from, length, stop) => {
  const { AudioContext } = globalThis;
  const wait = (ms) =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    });
  globalThis.AudioContext = class extends AudioContext {
    createGain() {
      const gain = super.createGain();
      const { gain: level } = gain;
      const set = level.setValueAtTime.bind(level);
      level.setValueAtTime = (value, time) => {
        level.setValueAtTime = set;
        wait(from).then(() => stop(this, length, wait));
        return set(value, time);
      };
      return gain;
    }
  };
  return () => {
    globalThis.AudioContext = AudioContext;
  };
};

const SUSPEND = async (context, length, wait) => {
  await context.suspend();
  await wait(length);
  await context.resume();
};

const BLOCK = (context, length) => {
  const until = performance.now() + length;
  while (performance.now() < until);
};

const blockStart = (length, isBefore) => {
  const { prototype: recorder } = globalThis.MediaRecorder;
  const { prototype: picture } = globalThis.CanvasCaptureMediaStreamTrack;
  const { start } = recorder;
  const { requestFrame } = picture;
  const block = () => {
    const until = performance.now() + length;
    while (performance.now() < until);
  };
  let count = 0;
  recorder.start = function (...args) {
    const isRender = ++count === 2;
    if (isRender && isBefore) block();
    start.apply(this, args);
    if (!isRender || isBefore) return;
    picture.requestFrame = function () {
      picture.requestFrame = requestFrame;
      block();
      this.requestFrame();
    };
  };
  return () => {
    recorder.start = start;
    picture.requestFrame = requestFrame;
  };
};

const STEADY = 20;
const MOST_WAIT_MS = 40000;
const BUSY = 'the machine is too busy to measure sound: run this file alone';

const BROWSER_STARTED = `
  const deadline = performance.now() + ${MOST_WAIT_MS};
  let steady = 0;
  while (steady < ${STEADY} && performance.now() < deadline) {
    const started = performance.now();
    await new Promise(resolve => setTimeout(resolve, 50));
    steady = performance.now() - started < 70 ? steady + 1 : 0;
  }
  const left = Math.round(deadline - performance.now());
  return { steady, waited: ${MOST_WAIT_MS} - left };
`;

const waitForBrowser = async (t, run) => {
  const started = await run(BROWSER_STARTED);
  t.diagnostic(JSON.stringify(started));
  assert.equal(started.steady, STEADY, BUSY);
};

const renderWith = (extension, hook) => `
  const { editFormatOf, renderEdit } =
    await import('/recording-edit-render.js');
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
  const restore = ${hook};
  const chunks = [];
  const { mime } = await renderEdit({
    parts, timeline, source, signal, format,
    write: async chunk => chunks.push(chunk),
  }).finally(() => restore?.());
  const output = new Blob(chunks, { type: mime });
  const media = await (${inspect})(output, false, ${tonesOf});
  return { ...media, lead: await (${leadOf})(output) };
`;

const renderCuts = (extension, stall = null, stop = SUSPEND) => {
  const at = JSON.stringify(stall);
  const hook = stall ? `await (${onSound})(...${at}, ${stop})` : 'null';
  return renderWith(extension, hook);
};

test(
  'Chrome renders and decodes the kept ranges across non-keyframe cuts',
  {
    timeout: 90000,
  },
  async (t) => {
    const run = await open(t);
    await waitForBrowser(t, run);
    for (const extension of ['mp4', 'webm']) {
      await t.test(extension, async (t) => {
        for (const turn of ['first', 'second']) {
          await t.test(`${turn} render of the page`, async (t) => {
            const result = await run(renderCuts(extension));
            if (!result) return void t.skip('format encoder unavailable');
            const early = PLACE + result.lead * 1000;
            const options = { early, late: START, sync: START };
            assertMedia(t, result, 2.12, [0.81, 1.36], options);
          });
        }
      });
    }
  },
);

const STALL = [200, 400];

test(
  'sound and picture stay together when the player stands still',
  {
    timeout: 90000,
  },
  async (t) => {
    const run = await open(t);
    for (const extension of ['mp4', 'webm']) {
      await t.test(extension, async (t) => {
        const result = await run(renderCuts(extension, STALL));
        if (!result) return void t.skip('format encoder unavailable');
        const { frames, tones, duration, lead } = result;
        const startOf = (samples, value) =>
          samples.find(([, marker]) => marker === value)[0] * 1000;
        const seams = [
          ['001', 16],
          ['101', 24],
        ].map(([color, pitch]) => ({
          seen: startOf(frames, color),
          heard: startOf(tones, pitch),
        }));
        t.diagnostic(JSON.stringify({ duration, lead, seams }));
        for (const { seen, heard } of seams) {
          const early = seen - heard;
          const isPlaced = early <= START + lead * 1000 && early >= -START;
          assert.ok(isPlaced, `the sound is ${early} ms early`);
        }
        assert.ok(seams[0].seen >= 810 + STALL[1] - START);
      });
    }
  },
);

const RANGES_MS = [810, 550, 760];
const MOST_LOST = 200;

test(
  'a render in a browser that has just started keeps every range together',
  {
    timeout: 90000,
  },
  async (t) => {
    for (const extension of ['mp4', 'webm']) {
      await t.test(extension, async (t) => {
        const run = await open(t);
        const result = await run(renderCuts(extension));
        if (!result) return void t.skip('format encoder unavailable');
        const { frames, tones, duration, lead } = result;
        const spans = spansOf(tones);
        const order = spans.map(({ pitch }) => pitch);
        const kept = [8, 16, 24];
        assert.deepEqual(
          order.filter((pitch, i) => pitch !== order[i - 1]),
          kept,
        );
        const colors = ['100', '001', '101'];
        const ranges = kept.map((value, i) => {
          const own = spans.filter(({ pitch }) => pitch === value);
          const [seen] = frames.find(([, marker]) => marker === colors[i]);
          const heard = own.reduce(
            (sum, { start, end }) => sum + end - start,
            0,
          );
          return { heard, early: seen * 1000 - own[0].start - lead * 1000 };
        });
        t.diagnostic(JSON.stringify({ duration, lead, ranges }));
        for (const [i, { heard, early }] of ranges.entries()) {
          const least = RANGES_MS[i] - MOST_LOST;
          assert.ok(heard >= least, `${heard} ms of ${i}`);
          const isSeam = i > 0;
          const isPlaced = !isSeam || Math.abs(early) <= START;
          assert.ok(isPlaced, `${early} ms early in ${i}`);
        }
      });
    }
  },
);

const START_STALL_MS = 300;
const START_STALLS = [
  { name: 'before the recorder starts', isBefore: true },
  { name: 'before the first picture', isBefore: false },
];

for (const { name, isBefore } of START_STALLS) {
  const title = `the first sound stays with its picture: a stop ${name}`;

  test(title, { timeout: 90000 }, async (t) => {
    const run = await open(t);
    await waitForBrowser(t, run);
    for (const extension of ['mp4', 'webm']) {
      await t.test(extension, async (t) => {
        const hook = `(${blockStart})(${START_STALL_MS}, ${isBefore})`;
        const result = await run(renderWith(extension, hook));
        if (!result) return void t.skip('format encoder unavailable');
        const { frames, tones, lead } = result;
        const spans = spansOf(tones);
        const seams = [
          ['100', 8, 0],
          ['001', 16, lead],
          ['101', 24, lead],
        ].map(([color, pitch, hidden]) => {
          const [seen] = frames.find(([, marker]) => marker === color);
          const { start } = spans.find((span) => span.pitch === pitch);
          return Math.round(start + (hidden - seen) * 1000);
        });
        t.diagnostic(JSON.stringify({ lead, seams }));
        const silence = isBefore ? 0 : START_STALL_MS;
        for (const [i, late] of seams.entries()) {
          const most = i === 0 ? START + silence : START;
          assert.ok(late >= -START && late <= most, `${seams} ms late`);
        }
      });
    }
  });
}

const TONE_STEP_MS = 5;
const SPARE = 80;
const LAST_STOPS = [
  { name: 'the player stood still', stop: SUSPEND, at: [640, 400] },
  { name: 'the page was busy', stop: BLOCK, at: [660, 250] },
];

for (const { name, stop, at } of LAST_STOPS) {
  const title = `sound stays in a range at whose end ${name}`;

  test(title, { timeout: 90000 }, async (t) => {
    const run = await open(t);
    for (const extension of ['mp4', 'webm']) {
      await t.test(extension, async (t) => {
        const result = await run(renderCuts(extension, at, stop));
        if (!result) return void t.skip('format encoder unavailable');
        const pitches = result.tones.map(([, pitch]) => pitch);
        const next = pitches.indexOf(16);
        const lengthOf = (list) =>
          list.filter((pitch) => pitch === 8).length * TONE_STEP_MS;
        const kept = lengthOf(pitches.slice(0, next));
        const moved = lengthOf(pitches.slice(next));
        const wanted = 810 - result.lead * 1000;
        t.diagnostic(JSON.stringify({ wanted, kept, moved }));
        assert.ok(kept >= wanted - SPARE, `${kept} of ${wanted} ms`);
        assert.equal(moved, 0);
      });
    }
  });
}

test(
  'a render keeps nothing that is heard or stamped inside a cut',
  {
    timeout: 150000,
  },
  async (t) => {
    const run = await open(t);
    for (const extension of ['mp4', 'webm']) {
      const lead = await leadFor(run, extension);
      for (const [name, pitches, speed] of [
        ['even', [8, 16, 24], 1],
        ['holed', [8, 16], 1],
        ['crossing', [8, 16], 1],
        ['even', [8, 16, 24], 1.5],
        ['even', [8, 16, 24], 2],
        ['even', [8, 16, 24], 0.5],
      ]) {
        await t.test(`${extension} ${name} at ${speed}`, async (t) => {
          const options = { lead, speed };
          const body = editEdges(extension, name, 'renderEdit', options);
          const result = await run(body);
          if (!result) return void t.skip('format encoder unavailable');
          const { tones, removed } = result;
          const spans = spansOf(tones);
          t.diagnostic(JSON.stringify({ removed, spans }));
          assert.ok(removed < REMOVED_LEVEL, `${removed} of a removed tone`);
          const heard = new Set(spans.map(({ pitch }) => pitch));
          assert.deepEqual([...heard], pitches);
        });
      }
    }
  },
);

test(
  'a decoder that loses a packet of sound hands the save to the player',
  {
    timeout: 90000,
  },
  async (t) => {
    const run = await open(t);
    await waitForBrowser(t, run);
    const result = await run(`
      const { editFormatOf } = await import('/recording-edit-render.js');
      const { codecEdit, canRetry } =
        await import('/recording-edit-codec.js');
      const { saveEdit } = await import('/recording-edit-save.js');
      const logic = await import('/recording-edit-logic.js');
      const { readPart, PartPlayer } =
        await import('/recording-edit-media.js');
      const format = editFormatOf(true);
      if (!format || !window.AudioEncoder) return null;
      const signal = new AbortController().signal;
      const blob = await (${fixture})(format.mime);
      const source = async () => blob;
      const player = new PartPlayer(document.createElement('video'), source);
      const part = await readPart(player, { index: 0 }, signal);
      player.clear();
      const cuts = [{ start: 1110, end: 1910 }];
      const timeline = logic.timelineOf(part.duration,
        { start: 0, end: part.duration, cuts });
      const entry = { chat: app.chat, chatName: app.chatName() };
      const options = {
        title: 'x', entry, parts: logic.partsOf([part]), timeline, source,
        signal, format, options: {}, write: async () => {},
      };
      const Native = window.AudioDecoder;
      let count = 0;
      window.AudioDecoder = class extends Native {
        constructor({ output, error }) {
          const drop = (data) => {
            if (++count % 10 === 0) data.close();
            else output(data);
          };
          super({ output: drop, error });
        }
      };
      try {
        const error = await codecEdit(options)
          .then(() => null, (reason) => reason);
        const id = await saveEdit(options);
        const meta = await app.api.recordingstore.meta({ recording: id });
        return { code: error?.code, canRetry: canRetry(error),
          state: meta.state, duration: meta.duration,
          wanted: timeline.duration };
      } finally {
        window.AudioDecoder = Native;
      }
    `);
    if (!result) return void t.skip('WebCodecs encoder unavailable');
    const { code, state, duration, wanted } = result;
    assert.equal(code, 'recording.error.audioDecode');
    assert.equal(result.canRetry, true);
    assert.equal(state, 'done');
    assert.ok(Math.abs(duration - wanted) <= START, `${duration} ms`);
  },
);
