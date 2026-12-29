'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const harness = require('./harness.js');
const {
  timeFromInput,
  timeInputOf,
} = require('../application/static/recording-edit-logic.js');
const {
  openTab,
  fixture,
  loadRecording,
  inspect,
  tonesOf,
  assertMedia,
  leadOf,
} = require('./recording-edit-fixture.js');

const dialog = '.recording-editor';
const row = (id) => `.recording-item[data-id="${id}"]`;
const control = (name) => `${dialog} [data-edit="${name}"]`;
const q = JSON.stringify;

const library = `
  const { listRecordings } = await import('/recording-client.js');
  const media = (${loadRecording});
  const digest = async (file) =>
    Array.from(new Uint8Array(
      await crypto.subtle.digest('SHA-256', await file.arrayBuffer()),
    )).join(',');
`;

const keys = `
  return (await listRecordings()).map(({ id }) => id).sort();
`;

const seed = `
  ${library}
  const { RecordingWriter, formatOf } = await import('/recorder.js');
  const format = formatOf((type) => MediaRecorder.isTypeSupported(type));
  const source = await (${fixture})(format.mime);
  const id = 'original';
  const metadata = {
    title: 'Original', call: 'example', imported: true,
    chat: app.chat, chatName: app.chatName(), started: Date.now(),
    mime: format.mime, extension: format.extension,
  };
  const writer = new RecordingWriter();
  try {
    await writer.open(id, metadata);
    await writer.write(id, source, 4200);
    window.original = await writer.close(id, 4200);
  } finally {
    writer.stop();
  }
  return digest(source);
`;

const readOriginal = `
  ${library}
  const { file, meta } = await media('original');
  return { hash: await digest(file), meta };
`;

const editItem = `
  const item = [...document.querySelectorAll('.recording-menu .menu-item')]
    .find((node) => node.textContent === 'Edit');
  item.click();
`;

const click = (tab, selector) =>
  tab.run(`
  document.querySelector(${q(selector)}).click();
`);

const clickEdit = (tab, name) => click(tab, control(name));

const drag = async (browser, tab, start, end, cancel = null) => {
  const send = (type, point, buttons) =>
    browser.request(
      'Input.dispatchMouseEvent',
      {
        type,
        ...point,
        buttons,
        button: 'left',
        clickCount: 1,
      },
      tab.sessionId,
    );
  await send('mousePressed', start, 1);
  await send('mouseMoved', end, 1);
  if (cancel) await cancel();
  await send('mouseReleased', end, 0);
};

const trackDrag = async (browser, tab, from, to, cancel) => {
  const area = await tab.run(`
    const track = document.querySelector(${q(control('track'))});
    track.scrollIntoView({ block: 'center', inline: 'nearest' });
    const box = track.getBoundingClientRect();
    return { left: box.left, width: box.width, y: box.top + box.height / 2 };
  `);
  const point = (fraction) => ({
    x: area.left + area.width * fraction,
    y: area.y,
  });
  await drag(browser, tab, point(from), point(to), cancel);
};

const input = (tab, selector, value, type) =>
  tab.run(`
  const input = document.querySelector(${q(selector)});
  input.value = ${q(value)};
  input.dispatchEvent(new Event(${q(type)}, { bubbles: true }));
`);

const cutField = (name) => {
  const selected = '[data-cut="select"][aria-pressed="true"]';
  return `${control('cuts')} li:has(${selected}) [data-time="cut-${name}"]`;
};

const time = (tab, name, value) => input(tab, cutField(name), value, 'change');

const cut = async (tab, start, end) => {
  await input(tab, control('scrub'), timeFromInput(start), 'input');
  await clickEdit(tab, 'new-cut');
  await tab.run(`
    const start = document.querySelector(${q(cutField('start'))});
    const end = document.querySelector(${q(cutField('end'))});
    start.value = ${q(start)};
    end.value = ${q(end)};
    start.dispatchEvent(new Event('change', { bubbles: true }));
  `);
};

const edit = async (tab, id, ready = true) => {
  await click(tab, `${row(id)} .recording-more`);
  await tab.run(editItem);
  if (ready) {
    await tab.wait(`return document.querySelector(${q(control('body'))})
      ?.checkVisibility();`);
  }
};

const waitStatus = (tab, text) =>
  tab.wait(`
  return document.querySelector(${q(control('status'))})?.textContent
    .includes(${q(text)});
`);

const waitForCopy = async (tab) => {
  await tab.wait(`return !app.recordings.editor &&
    app.recordings.view.selection[0]?.startsWith('edited-');`);
  assert.equal(await tab.run('return app.recordings.selected;'), '');
  return tab.run('return app.recordings.view.selection[0];');
};

const savedMedia = (id, silent = false) => `
  ${library}
  const { meta, file } = await media(${q(id)});
  const poster = await fetch(meta.posterUrl);
  if (!poster.ok || poster.headers.get('Content-Type') !== 'image/jpeg') {
    throw new Error('Recording poster is unavailable');
  }
  const response = await fetch('/recordings/' + meta.id + '/' + file.name, {
    headers: { Range: 'bytes=0-15' },
  });
  const result = await (${inspect})(file, ${silent}, ${tonesOf});
  return { meta, result, size: file.size, poster: (await poster.blob()).size,
    range: response.status };
`;

const holdWaveform = `
  const editor = app.recordings.editor;
  await editor.waveformJob?.done;
  const open = editor.hooks.withSource;
  const started = Promise.withResolvers();
  window.waveformGate = Promise.withResolvers();
  editor.hooks.withSource = async (parts, run) => {
    editor.hooks.withSource = open;
    started.resolve();
    await waveformGate.promise;
    return open(parts, run);
  };
  editor.waveforms.clear();
  editor.loadWaveforms();
  await started.promise;
  window.heldWaveform = editor.waveformJob;
`;

const waveformDrawn = `
  const canvas = document.querySelector('[data-edit="waveform"]');
  const { width, height } = canvas;
  const context = canvas.getContext('2d');
  const row = Math.floor(height / 4);
  const image = context.getImageData(0, row, width, 1);
  return image.data.some((alpha, index) => index % 4 === 3 && alpha > 0);
`;

test(
  'scenario 24: edit and save a new recording from the library',
  {
    timeout: 150000,
  },
  async (t) => {
    await harness.startCallServer(t);
    const browser = await harness.launch(t, harness.MEDIA_FLAGS);
    const peer = await openTab(browser);
    const tab = await openTab(browser);
    await harness.openChat(browser, tab.sessionId, await harness.general());
    const hash = await tab.run(seed);
    const meta = await tab.run('return original;');
    await click(tab, '#recordings-btn');
    await tab.wait(`return !!document.querySelector(${q(row('original'))});`);
    await t.test(
      'draws the waveform while the preview is loading',
      async () => {
        await tab.run(`
        const recordings = app.recordings;
        const source = recordings.editSource;
        const preview = Promise.withResolvers();
        let reads = 0;
        recordings.editSource = async (part, signal, bytes) => {
          if (part.entry?.id === original.id && !bytes && ++reads === 2) {
            window.previewLoading = true;
            await preview.promise;
          }
          return source.call(recordings, part, signal, bytes);
        };
        window.releasePreview = () => {
          recordings.editSource = source;
          preview.resolve();
        };
      `);
        try {
          await edit(tab, 'original');
          await tab.wait('return window.previewLoading;');
          await tab.wait(waveformDrawn);
        } finally {
          await tab.run('releasePreview();');
        }
      },
    );
    await t.test(
      'zoomed-out waveform shows quiet and loud audio under high peaks',
      async () => {
        const bars = await tab.run(`
          const { timelineView: view } = app.recordings.editor;
          const { duration, parts, levels, preview } = view;
          const samples = new Float32Array(32000);
          const long = { key: 'test', start: 0, end: 800000, duration: 800000 };
          for (let i = 0; i < samples.length; i += 2) {
            samples[i] = i < 16000 ? 0.04 : 0.36;
            samples[i + 1] = 0.95;
          }
          const heightAt = (fraction) => {
            const canvas = view.nodes.waveform;
            const x = Math.floor(canvas.width * fraction);
            const ctx = canvas.getContext('2d');
            const pixels = ctx.getImageData(x, 0, 1, canvas.height).data;
            let rows = 0;
            for (let i = 3; i < pixels.length; i += 4) {
              if (pixels[i]) rows++;
            }
            return rows / canvas.height;
          };
          try {
            view.setDuration(long.duration);
            view.setWaveform([long], new Map(), {
              key: long.key, levels: samples.subarray(0, 16000),
            });
            view.paintWaveform();
            const partial = [heightAt(0.25), heightAt(0.75)];
            view.setWaveform([long], new Map([[long.key, samples]]));
            view.paintWaveform();
            return { partial, full: [heightAt(0.25), heightAt(0.75)] };
          } finally {
            view.setDuration(duration);
            view.setWaveform(parts, levels, preview);
          }
        `);
        const [quiet, loud] = bars.full;
        assert.deepEqual(bars.partial, [quiet, 0]);
        assert.ok(quiet > 0.1 && quiet < 0.3, quiet);
        assert.ok(loud > 0.45 && loud < 0.7, loud);
      },
    );
    await t.test(
      'preview playback keeps waveform generation running',
      async () => {
        await tab.run(holdWaveform);
        try {
          await clickEdit(tab, 'play');
          assert.equal(
            await tab.run('return heldWaveform.controller.signal.aborted;'),
            false,
          );
          await tab.wait(`
            const { video } = app.recordings.editor;
            return !video.paused && video.currentTime > 0;
          `);
        } finally {
          await tab.run(
            'waveformGate.resolve(); app.recordings.editor.seek(0);',
          );
        }
      },
    );
    await t.test(
      'silence detection shares the in-flight waveform analysis',
      async () => {
        await tab.run(holdWaveform);
        try {
          await clickEdit(tab, 'silence');
          assert.equal(
            await tab.run('return heldWaveform.controller.signal.aborted;'),
            false,
          );
          await waitStatus(tab, 'Detecting silent pauses');
        } finally {
          await tab.run('waveformGate.resolve();');
        }
        await tab.wait(`
          const editor = app.recordings.editor;
          return !editor.tool && editor.waveforms.has(editor.parts[0].key);
        `);
        await waitStatus(tab, 'No additional silent pauses');
        assert.equal(
          await tab.run(`
            return app.recordings.editor.nodes['pause-controls'].hidden;
          `),
          true,
        );
      },
    );
    await t.test(
      'changing clips waits for canceled waveform work',
      async () => {
        await tab.run(holdWaveform);
        try {
          const state = await tab.run(`
          const editor = app.recordings.editor;
          editor.nodes['add-recording'].click();
          const picker = editor.nodes['insert-dialog'];
          const width = picker.getBoundingClientRect().width;
          const wide = picker.open && width >= Math.min(720, innerWidth - 32);
          editor.nodes['insert-list'].querySelector('[data-id="original"]')
            .click();
          return [heldWaveform.controller.signal.aborted, editor.parts.length,
            wide];
        `);
          assert.deepEqual(state, [true, 1, true]);
        } finally {
          await tab.run('waveformGate.resolve();');
        }
        await tab.wait(`const editor = app.recordings.editor;
        return !editor.tool && editor.parts.length === 2;`);
        await clickEdit(tab, 'undo');
        await tab.wait('return app.recordings.editor.parts.length === 1;');
      },
    );
    await t.test(
      'full-screen editor cuts, zooms and scrolls by mouse and touch',
      async () => {
        assert.equal(
          await tab.run(`
        const dialog = document.querySelector('.recording-editor');
        const { top, left, width, height } = dialog.getBoundingClientRect();
        return top === 0 && left === 0 && width === innerWidth &&
          height === innerHeight && !app.canRestart();
      `),
          true,
        );
        await tab.wait(waveformDrawn);
        await tab.run(`
          const track = document.querySelector(${q(control('track'))});
          track.addEventListener('pointerdown', ({ pointerId }) => {
            window.cutPointer = pointerId;
          }, { once: true });
        `);
        await trackDrag(browser, tab, 0.16, 0.29, async () => {
          await tab.wait('return Boolean(app.recordings.editor.drawnCut);');
          await tab.run(`
            const track = document.querySelector(${q(control('track'))});
            track.dispatchEvent(new PointerEvent('pointercancel', {
              pointerId: cutPointer,
            }));
          `);
        });
        assert.deepEqual(
          await tab.run('return app.recordings.editor.draft.cuts;'),
          [],
        );
        await trackDrag(browser, tab, 0.16, 0.29);
        const first = await tab.run(
          'return app.recordings.editor.draft.cuts[0];',
        );
        assert.ok(first.end > first.start);
        await trackDrag(browser, tab, 0.7, 0.55);
        assert.equal(
          await tab.run(`
        return document.querySelectorAll('.recording-edit-cut-range').length;
      `),
          2,
        );
        await click(tab, `${control('cut-lane')} button:first-child`);
        const edge = await tab.run(`
        const handle = document.querySelector('[data-handle="cut-end"]');
        const box = handle.getBoundingClientRect();
        return { x: box.x + box.width / 2, y: box.y + box.height * .7 };
      `);
        await drag(browser, tab, edge, { x: edge.x + 28, y: edge.y });
        assert.ok(
          await tab.run(`
        return app.recordings.editor.draft.cuts[0].end > ${first.end};
      `),
        );
        await clickEdit(tab, 'zoom-in');
        await clickEdit(tab, 'zoom-in');
        await tab.wait(`
        return document.querySelector(${q(control('zoom-level'))})
          .textContent.replace(/[\\u2068\\u2069]/g, '') === '4×';
      `);
        const viewport = q(control('viewport'));
        const wheel = await tab.run(`
          const viewport = document.querySelector(${viewport});
          const timeline = viewport.closest('.recording-edit-timeline');
          if (timeline.querySelector('input[type="range"]')) {
            throw new Error('Unexpected second timeline scroll control');
          }
          viewport.scrollIntoView({ block: 'nearest' });
          const box = viewport.getBoundingClientRect();
          return { x: box.left + box.width / 2, y: box.top + 10,
            before: viewport.scrollLeft };
        `);
        await browser.request(
          'Input.dispatchMouseEvent',
          {
            type: 'mouseWheel',
            x: wheel.x,
            y: wheel.y,
            deltaX: 240,
            deltaY: 0,
          },
          tab.sessionId,
        );
        await tab.wait(`
          const { scrollLeft } = document.querySelector(${viewport});
          return scrollLeft > ${wheel.before};
        `);
        const ruler = await tab.run(`
        const viewport = document.querySelector(${q(control('viewport'))});
        const ruler = document.querySelector(${q(control('ruler'))});
        const box = viewport.getBoundingClientRect();
        const rail = ruler.getBoundingClientRect();
        const x = box.left + box.width * .5;
        const expected = (x - rail.left) / rail.width *
          app.recordings.editor.duration;
        return { x, y: rail.y + rail.height / 2, expected,
          scroll: viewport.scrollLeft, width: viewport.scrollWidth };
      `);
        assert.ok(ruler.scroll > 0);
        assert.ok(ruler.width > 3 * ruler.x);
        const point = { x: ruler.x, y: ruler.y };
        await drag(browser, tab, point, point);
        assert.ok(
          await tab.run(`
        return Math.abs(app.recordings.editor.time - ${ruler.expected}) < 5;
      `),
        );
        const beforeSwipe = await tab.run(`
          return {
            left: document.querySelector(${viewport}).scrollLeft,
            time: app.recordings.editor.time,
          };
        `);
        const touch = (type, touchPoints) =>
          browser.request(
            'Input.dispatchTouchEvent',
            { type, touchPoints },
            tab.sessionId,
          );
        await touch('touchStart', [point]);
        for (const dx of [30, 60, 90]) {
          await touch('touchMove', [{ x: point.x - dx, y: point.y }]);
        }
        await touch('touchEnd', []);
        await tab.wait(`
          return document.querySelector(${viewport}).scrollLeft >
            ${beforeSwipe.left};
        `);
        assert.equal(
          await tab.run('return app.recordings.editor.time;'),
          beforeSwipe.time,
        );
        await clickEdit(tab, 'zoom-out');
        await clickEdit(tab, 'zoom-fit');
        assert.deepEqual(
          await tab.run(`
        const viewport = document.querySelector(${q(control('viewport'))});
        for (let i = 0; i < 5; i++) {
          await new Promise((resolve) => requestAnimationFrame(resolve));
        }
        const { scrollLeft, scrollWidth, clientWidth } = viewport;
        return { left: scrollLeft, hidden: scrollWidth - clientWidth };
      `),
          { left: 0, hidden: 0 },
        );
        for (let i = 0; i < 3; i++) await clickEdit(tab, 'undo');
        assert.equal(
          await tab.run('return app.recordings.editor.dirty;'),
          false,
        );
      },
    );
    await t.test(
      'selecting spans reveals only fully hidden ranges and never seeks',
      async () => {
        const result = await tab.run(`
        const editor = app.recordings.editor;
        const { viewport, scrub } = editor.nodes;
        const view = editor.timelineView;
        editor.seek(750);
        editor.newCut({ start: 2500, end: 3000 });
        editor.newCut({ start: 100, end: 500 });
        const selected = editor.cutIndex;
        view.setZoom(8);
        const left = viewport.getBoundingClientRect().left;
        viewport.scrollLeft += view.screenPoint(300) - left;
        const before = viewport.scrollLeft;
        const [first, second] = editor.cutRows;
        first.select.click();
        const partial = viewport.scrollLeft;
        first.marker.click();
        const marker = viewport.scrollLeft;
        second.select.click();
        const x = view.screenPoint(2500) - left;
        return {
          selected, partial: partial === before, marker: marker === before,
          revealed: x >= 0 && x < viewport.clientWidth,
          time: editor.time, scrub: Number(scrub.value),
          active: editor.cutIndex,
        };
      `);
        assert.deepEqual(result, {
          selected: 0,
          partial: true,
          marker: true,
          revealed: true,
          time: 750,
          scrub: 750,
          active: 1,
        });
        await clickEdit(tab, 'zoom-fit');
        await time(tab, 'start', '00:00:00.500');
        assert.deepEqual(
          await tab.run(`
        const { draft, cutIndex, cutRows } = app.recordings.editor;
        return [draft.cuts, cutIndex, cutRows.length];
      `),
          [[{ start: 100, end: 3000 }], 0, 1],
        );
        for (let i = 0; i < 3; i++) await clickEdit(tab, 'undo');
      },
    );
    await t.test(
      'inline times autosave on selection change and × removes a cut',
      async () => {
        await cut(tab, '00:00:01.000', '00:00:01.500');
        await cut(tab, '00:00:02.000', '00:00:02.500');
        await click(tab, `${control('cuts')} li:first-child button`);
        await time(tab, 'start', 'invalid');
        await waitStatus(tab, 'start before end');
        assert.deepEqual(
          await tab.run(`
            const editor = app.recordings.editor;
            editor.newCut({ start: 100, end: 200 });
            const [added, invalid] = editor.cutRows;
            const fields = [added.start.value, invalid.start.value];
            added.remove.click();
            return fields;
          `),
          ['00:00:00.100', 'invalid'],
        );
        assert.equal(
          await tab.run(`return document.querySelector(${q(cutField('start'))})
            .getAttribute('aria-invalid');`),
          'true',
        );
        await time(tab, 'start', '00:00:01.000');
        await tab.run(`
          const input = document.querySelector(${q(cutField('end'))});
          input.focus();
          input.select();
        `);
        await browser.request(
          'Input.insertText',
          { text: '00:00:01.700' },
          tab.sessionId,
        );
        await click(tab, `${control('cut-lane')} button:nth-child(2)`);
        assert.deepEqual(
          await tab.run(`
            const editor = app.recordings.editor;
            return { cuts: editor.draft.cuts, index: editor.cutIndex };
          `),
          {
            cuts: [
              { start: 1000, end: 1700 },
              { start: 2000, end: 2500 },
            ],
            index: 1,
          },
        );
        assert.deepEqual(
          await tab.run(`
            const editor = app.recordings.editor;
            const { cutRows } = editor;
            const first = [...cutRows[0].element.children];
            const second = [...cutRows[1].element.children];
            const press = (key) => document.activeElement.dispatchEvent(
              new KeyboardEvent('keydown', { key, bubbles: true }),
            );
            first[1].focus();
            press('ArrowRight');
            const right = document.activeElement === first[2];
            press('ArrowDown');
            const down = document.activeElement === second[2];
            press('ArrowRight');
            const length = document.activeElement === second[3];
            press('ArrowLeft');
            press('ArrowUp');
            const up = document.activeElement === first[2];
            const selected = getComputedStyle(first[2]).backgroundColor;
            const other = getComputedStyle(first[1]).backgroundColor;
            const bounds = (cell) => cell.getBoundingClientRect();
            const gaps = [
              bounds(first[1]).left - bounds(first[0]).right,
              bounds(second[0]).top - bounds(first[0]).bottom,
            ];
            return {
              right, down, length, up,
              highlighted: selected !== other,
              heights: [...new Set(first.map((cell) => cell.offsetHeight))],
              gaps,
              label: first[0].textContent,
              duration: first[3].textContent,
            };
          `),
          {
            right: true,
            down: true,
            length: true,
            up: true,
            highlighted: true,
            heights: [28],
            gaps: [2, 2],
            label: '#1',
            duration: '00:00.700',
          },
        );
        const cutCount = 32;
        await tab.run(`
          const editor = app.recordings.editor;
          for (let i = 2; i < ${cutCount}; i++) {
            const start = 2600 + i * 40;
            editor.newCut({ start, end: start + 20 });
          }
        `);
        assert.deepEqual(
          await tab.run(`
            const list = document.querySelector(${q(control('cuts'))});
            const start = list.querySelector('[data-time="cut-start"]');
            const end = list.querySelector('[data-time="cut-end"]');
            const remove = list.querySelector('[data-cut="remove"]');
            const [startHeading, endHeading, lengthHeading] =
              list.previousElementSibling.children;
            const bounds = (cell) => cell.getBoundingClientRect();
            return {
              scrolls: list.scrollHeight > list.clientHeight,
              roomForRows: list.clientHeight > 240,
              fits: list.scrollWidth === list.clientWidth,
              labels: [start, end].map((cell) =>
                cell.getAttribute('aria-label')
                  .replace(/[\\u2068\\u2069]/g, '')),
              startAligned: bounds(start).left === bounds(startHeading).left,
              endAligned: bounds(end).left === bounds(endHeading).left,
              sameHeight: bounds(start).bottom === bounds(end).bottom,
              removeFits: bounds(end).right <= bounds(remove).left,
              squareRemove: remove.offsetWidth === remove.offsetHeight,
              lengthHeading: lengthHeading.textContent,
            };
          `),
          {
            scrolls: true,
            roomForRows: true,
            fits: true,
            labels: ['Cut 1 start', 'Cut 1 end'],
            startAligned: true,
            endAligned: true,
            sameHeight: true,
            removeFits: true,
            squareRemove: true,
            lengthHeading: 'Length',
          },
        );
        await click(
          tab,
          `${control('cuts')} li:nth-child(2) [data-cut="remove"]`,
        );
        assert.equal(
          await tab.run('return app.recordings.editor.draft.cuts.length;'),
          cutCount - 1,
        );
        await clickEdit(tab, 'undo');
        assert.deepEqual(
          await tab.run('return app.recordings.editor.draft.cuts[1];'),
          { start: 2000, end: 2500 },
        );
        await tab.run(`
          const editor = app.recordings.editor;
          while (editor.history.canUndo) editor.nodes.undo.click();
        `);
      },
    );
    await t.test(
      'play skips cuts at the recording edges and inside',
      async () => {
        const duration = await tab.run(
          'return app.recordings.editor.duration;',
        );
        await cut(tab, '00:00:00.000', '00:00:00.300');
        await cut(tab, '00:00:04.020', timeInputOf(duration));
        await cut(tab, '00:00:01.110', '00:00:01.910');
        await cut(tab, '00:00:02.460', '00:00:03.260');
        await clickEdit(tab, 'undo');
        await clickEdit(tab, 'undo');
        assert.equal(
          await tab.run(`
      return document.querySelectorAll('.recording-edit-cuts li').length;
    `),
          3,
        );
        await clickEdit(tab, 'redo');
        await clickEdit(tab, 'redo');
        await click(tab, `${control('cuts')} li:nth-child(3) button`);
        await time(tab, 'end', '00:00:03.410');
        await tab.run(`
          const { video } = app.recordings.editor;
          const play = video.play.bind(video);
          window.playStarts = [];
          video.play = () => {
            playStarts.push(Math.round(video.currentTime * 1000));
            return play();
          };
        `);
        await input(tab, control('scrub'), 1000, 'input');
        await clickEdit(tab, 'play');
        await tab.wait(`
          const { nodes, video } = app.recordings.editor;
          const label = nodes.play.getAttribute('aria-label');
          return label === 'Play' && video.paused && playStarts.length === 3;
        `);
        assert.deepEqual(
          await tab.run('return playStarts;'),
          [1000, 1910, 3410],
        );
        assert.equal(
          await tab.run(`
          const editor = app.recordings.editor;
          return Number(editor.nodes.scrub.max) === editor.duration;
        `),
          true,
        );
        await clickEdit(tab, 'undo');
        await tab.run('history.back();');
        await tab.wait(
          'return Boolean(document.querySelector(".confirm[open]"));',
        );
        await click(tab, '.confirm-cancel');
        assert.equal(
          await tab.run(`return app.recordings.editor.dirty;`),
          true,
        );
      },
    );
    await t.test(
      'another tab cannot repair or publish an active save',
      async () => {
        await tab.run(`
          const { RecordingWriter } = await import('/recorder.js');
          const prototype = RecordingWriter.prototype;
          const nativeOpen = prototype.open;
          const nativeWrite = prototype.write;
          window.writeGate = Promise.withResolvers();
          prototype.open = async function (id, meta) {
            prototype.open = nativeOpen;
            const result = await nativeOpen.call(this, id, meta);
            window.pendingEdit = { id, extension: meta.extension };
            return result;
          };
          prototype.write = async function (...args) {
            prototype.write = nativeWrite;
            await writeGate.promise;
            return nativeWrite.apply(this, args);
          };
        `);
        await tab.run(`
          const mode = app.recordings.editor.nodes['cut-mode'];
          mode.value = 'encode';
          mode.dispatchEvent(new Event('change'));
        `);
        await tab.run(holdWaveform);
        try {
          await clickEdit(tab, 'save');
          assert.equal(
            await tab.run('return heldWaveform.controller.signal.aborted;'),
            true,
          );
          assert.deepEqual(await tab.run(library + keys), ['original']);
          assert.deepEqual(
            await tab.run(`
              const sidebar = document.querySelector('#activity-list');
              return {
                progress: sidebar.querySelector('.activity-detail').textContent,
                cancel: app.recordings.editor.nodes['cancel-save']
                  .textContent.trim(),
              };
            `),
            { progress: 'Saving · 0%', cancel: 'cancel' },
          );
        } finally {
          await tab.run('waveformGate.resolve();');
        }
        assert.equal(
          await tab.run(`
            const progress = document.querySelector('[data-edit=progress]');
            const style = getComputedStyle(progress);
            return progress.checkVisibility() && style.height === '10px' &&
              style.borderTopWidth === '0px' && style.borderRadius === '8px';
          `),
          true,
        );
        await tab.wait('return Boolean(window.pendingEdit);');
        const { id, extension } = await tab.run('return pendingEdit;');
        const url = `/recordings/${id}/program.${extension}`;
        assert.equal(
          await peer.run(`return (await fetch(${q(url)}, {
            method: 'HEAD',
          })).status;`),
          404,
        );
        assert.equal(
          await peer.run(`
      const { RecordingWriter } = await import('/recorder.js');
      const writer = new RecordingWriter();
      try { return (await writer.repair()).repaired; }
      finally { writer.stop(); }
    `),
          0,
        );
        await peer.run('await app.recordings.refresh();');
        assert.equal(
          await peer.run(`
      return !!document.querySelector('.recording-item[data-id^=edited]');
    `),
          false,
        );
        await clickEdit(tab, 'cancel-save');
        await tab.run('writeGate.resolve();');
        await waitStatus(tab, 'Saving canceled');
        assert.deepEqual(await tab.run(library + keys), ['original']);
      },
    );
    await t.test(
      'a storage write failure preserves the draft and source',
      async () => {
        await tab.run(`
      const { RecordingWriter } = await import('/recorder.js');
      window.nativeWrite = RecordingWriter.prototype.write;
      RecordingWriter.prototype.write = async () => {
        throw new Error('Injected storage failure');
      };
    `);
        await clickEdit(tab, 'save');
        await waitStatus(tab, 'Injected storage failure');
        assert.deepEqual(await tab.run(library + keys), ['original']);
        assert.deepEqual(await tab.run(readOriginal), { hash, meta });
        await tab.run(`
      const { RecordingWriter } = await import('/recorder.js');
      RecordingWriter.prototype.write = nativeWrite;
    `);
      },
    );
    await t.test(
      'a cut never changes the container and names the mode that can',
      async () => {
        const result = await tab.run(`
      const editor = app.recordings.editor;
      const [part] = editor.parts;
      const { entry } = part;
      const { source } = editor.hooks;
      const mode = editor.nodes['cut-mode'];
      const chosen = mode.value;
      const native = MediaRecorder.isTypeSupported;
      const { signal } = new AbortController();
      const late = Array.from({ length: 70 }, (_, i) => i * 60);
      [late[20], late[21]] = [late[21], late[20]];
      const mixed = await (${fixture})(
        'video/webm;codecs=vp9,opus', false, false, 500, { late });
      const files = [mixed, new Blob([new Uint8Array(64)])];
      const saved = [];
      try {
        part.entry = { ...entry, extension: 'webm' };
        MediaRecorder.isTypeSupported = (type) =>
          type.startsWith('video/mp4') && native.call(MediaRecorder, type);
        for (const [name, file] of ['smart', 'copy'].flatMap(
          (way) => files.map((item) => [way, item]))) {
          editor.hooks.source = async () => file;
          const { timeline } = editor;
          mode.value = name;
          const output = editor.outputOf(timeline);
          const error = await editor
            .saveCopy({ title: 'x', timeline, output }, signal, {})
            .then(() => null, (reason) => reason);
          saved.push([mode.value, output.smartFormat, error?.code]);
        }
        return saved;
      } finally {
        MediaRecorder.isTypeSupported = native;
        mode.value = chosen;
        editor.hooks.source = source;
        part.entry = entry;
      }
    `);
        const refused = 'recording.error.needsEncoding';
        const broken = 'recording.error.webmLayout';
        assert.deepEqual(result, [
          ['smart', null, refused],
          ['smart', null, broken],
          ['copy', null, refused],
          ['copy', null, broken],
        ]);
      },
    );
    await t.test(
      'an undecodable export never reaches the library',
      async () => {
        await tab.run(`
      const { RecordingWriter } = await import('/recorder.js');
      const prototype = RecordingWriter.prototype;
      window.nativeWrite = prototype.write;
      prototype.write = function (id, chunk, duration) {
        return nativeWrite.call(this, id, Uint8Array.of(1, 2, 3), duration);
      };
    `);
        await clickEdit(tab, 'save');
        await waitStatus(tab, 'could not be decoded');
        assert.deepEqual(await tab.run(library + keys), ['original']);
        assert.deepEqual(await tab.run(readOriginal), { hash, meta });
        await tab.run(`
      const { RecordingWriter } = await import('/recorder.js');
      RecordingWriter.prototype.write = nativeWrite;
    `);
      },
    );
    await t.test(
      'decodes a saved copy and keeps it after source deletion',
      async (t) => {
        await input(tab, control('copy-title'), 'Interview excerpt', 'input');
        await clickEdit(tab, 'save');
        await clickEdit(tab, 'save');
        const id = await waitForCopy(tab);
        const saved = await tab.run(savedMedia(id));
        assert.equal(saved.meta.title, 'Interview excerpt');
        assert.ok(Math.abs(saved.meta.duration - 2120) <= 100);
        assert.equal(saved.meta.state, 'done');
        assert.equal(saved.meta.call, undefined);
        assert.equal(saved.meta.size, saved.size);
        assert.ok(saved.poster > 0);
        assert.equal(saved.range, 206);
        const lead = await tab.run(`${library}
          const { file } = await media('original');
          return (${leadOf})(file);`);
        const quiet = lead * 1000;
        assertMedia(t, saved.result, 2.12, [0.81, 1.36], { quiet });
        assert.deepEqual(await tab.run(readOriginal), { hash, meta });
        await click(tab, `${row('original')} .recording-delete`);
        await tab.wait(
          'return Boolean(document.querySelector(".confirm[open]"));',
        );
        await click(tab, '.confirm-action');
        await tab.wait(
          `return !document.querySelector(${q(row('original'))});`,
        );
        assert.deepEqual(await tab.run(library + keys), [id]);
        const reopened = await tab.run(savedMedia(id));
        assert.equal(reopened.result.duration, saved.result.duration);
        await edit(tab, id);
        await tab.run(holdWaveform);
        try {
          await clickEdit(tab, 'close');
          await tab.wait('return !app.recordings.editor;');
          assert.equal(
            await tab.run('return heldWaveform.controller.signal.aborted;'),
            true,
          );
        } finally {
          await tab.run('waveformGate.resolve(); await heldWaveform.done;');
        }
      },
    );
    await t.test(
      'saves each selected span locally with its own thumbnail',
      async () => {
        const [source] = await tab.run(library + keys);
        await edit(tab, source);
        assert.equal(
          await tab.run(`
            return app.recordings.editor.nodes['save-spans'].disabled;
          `),
          true,
        );
        await tab.run(`
          const editor = app.recordings.editor;
          editor.newCut({ start: 900, end: 1700 });
          editor.newCut({ start: 100, end: 400 });
          editor.newCut({ start: 300, end: 600 });
        `);
        await input(tab, control('copy-title'), 'Excerpt', 'input');
        await tab.run(`
          window.spanDownloads = 0;
          app.recordings.editor.hooks.exportCopy = () => spanDownloads++;
        `);
        await clickEdit(tab, 'save-spans');
        await tab.wait(`
          const recordings = app.recordings;
          const ids = recordings.view.selection;
          return !recordings.editor && ids.length === 2 &&
            ids.every((id) => recordings.view.row(id)
              .querySelector('img')?.naturalWidth > 0);
        `);
        const result = await tab.run(`
          ${library}
          const items = (await listRecordings())
            .filter(({ title }) => title.startsWith('Excerpt (span '))
            .sort((a, b) => a.title.localeCompare(b.title));
          return {
            titles: items.map(({ title }) => title),
            durations: items.map(({ duration }) => duration),
            player: app.recordings.selected,
            downloads: spanDownloads,
          };
        `);
        assert.deepEqual(result.titles, [
          'Excerpt (span 1)',
          'Excerpt (span 2)',
        ]);
        assert.ok(Math.abs(result.durations[0] - 500) <= 100, result.durations);
        assert.ok(Math.abs(result.durations[1] - 800) <= 100, result.durations);
        assert.equal(result.player, '');
        assert.equal(result.downloads, 0);
      },
    );
    await t.test(
      'startup repair deletes an abandoned editor write',
      async () => {
        const existing = await tab.run(library + keys);
        const draft = await openTab(browser);
        const preview = '/recordings/edited-ended/program.mp4?preview=1';
        const check = `return (await fetch(${q(preview)}, {
          method: 'HEAD',
        })).status;`;
        await draft.run(`
          const { RecordingWriter } = await import('/recorder.js');
          const writer = new RecordingWriter();
          const meta = {
            title: 'Abandoned edit', started: Date.now(),
            extension: 'mp4', mime: 'video/mp4',
          };
          for (const id of ['edited-abandoned', 'edited-ended']) {
            await writer.open(id, meta);
            await writer.write(id, Uint8Array.of(1, 2, 3), 100);
          }
          await writer.finishEdit('edited-ended', 100);
          writer.stop();
        `);
        assert.equal(await peer.run(check), 200);
        await browser.request('Target.closeTarget', {
          targetId: draft.targetId,
        });
        await peer.wait(`
          const { repaired } = await app.api.recordingstore.repair({});
          window.abandonedRecovered = (window.abandonedRecovered ?? 0) +
            repaired;
          return abandonedRecovered === 2;
        `);
        assert.equal(await peer.run(check), 404);
        assert.deepEqual(await tab.run(library + keys), existing);
      },
    );
  },
);
