'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const harness = require('./harness.js');
const { fixture, loadRecording } = require('./recording-edit-fixture.js');
const { chatScript } = require('./fixtures/chat-tab.js');

const waveform = fs
  .readFileSync(path.join(__dirname, 'fixtures/waveform.mp4'))
  .toString('base64');
const fragmentedWaveform = fs
  .readFileSync(path.join(__dirname, 'fixtures/waveform-fragmented.mp4'))
  .toString('base64');

const q = JSON.stringify;
const editor = '.recording-editor';
const edit = (name) => `${editor} [data-edit="${name}"]`;
const toolTab = (name) => `[data-editor-tab="${name}"]`;
const row = (id) => `.recording-item[data-id="${id}"]`;
const click = (tab, selector) =>
  tab.run(`
  document.querySelector(${q(selector)}).click();
`);
const set = (tab, selector, value, event = 'change') =>
  tab.run(`
  const input = document.querySelector(${q(selector)});
  input.value = ${q(value)};
  input.dispatchEvent(new Event(${q(event)}, { bubbles: true }));
`);
const option = (tab, name, value) => set(tab, `[data-option="${name}"]`, value);
const choose = async (tab, id, action) => {
  await click(tab, `${row(id)} .recording-more`);
  await click(tab, `.recording-menu [data-action="${action}"]`);
  if (action === 'delete') {
    await tab.run(
      `document.querySelector('xxii-confirm .confirm-action')?.click();`,
    );
  }
};

const transfer = (tab, selector, names) =>
  tab.run(`
  const data = new DataTransfer();
  for (const name of ${q(names)}) {
    const file = new File([videoFixture], name + '.' + fixtureExtension,
      { type: videoFixture.type });
    data.items.add(file);
  }
  const input = document.querySelector(${q(selector)});
  input.files = data.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
`);

const readEntries = `
  const { listRecordings } = await import('/recording-client.js');
  const media = (${loadRecording});
`;

const originalOf = (tab, title) =>
  tab.run(`
  ${readEntries}
  return (await listRecordings()).find(({ title }) =>
    title === ${q(title)})?.id ?? null;
`);

const waveformCached = (id) => `
  const { audioCacheOf, readAudioCache } =
    await import('/recording-audio-cache.js');
  const { recordingApi } = await import('/recording-client.js');
  const { AUDIO_WINDOW_MS, emptyLevels } =
    await import('/video-edit-silence.js');
  const entry = await recordingApi().meta({ recording: ${q(id)} });
  const { duration } = entry;
  const part = { entry, localIndex: 0, duration };
  const cache = await audioCacheOf(part, entry);
  const values = emptyLevels(Math.ceil(duration / AUDIO_WINDOW_MS));
  return readAudioCache(cache, values);
`;

test(
  'video editor joins, crops and exports media for chat',
  {
    timeout: 120000,
  },
  async (t) => {
    await harness.startCallServer(t);
    const browser = await harness.launch(t, harness.MEDIA_FLAGS);
    const { sessionId } = await harness.openAs(t, browser, 'Editor');
    const tab = {
      sessionId,
      run: (body) => harness.run(browser, sessionId, body),
      wait: (body) => harness.wait(browser, sessionId, body),
    };
    await tab.run(`
    const { formatOf } = await import('/recorder.js');
    const format = formatOf((type) => MediaRecorder.isTypeSupported(type));
    window.fixtureExtension = format.extension;
    window.videoFixture = await (${fixture})(format.mime, false, true);
    window.saveRequests = [];
    const root = await navigator.storage.getDirectory();
    window.saveTarget = await root.getFileHandle('saved-as', { create: true });
    window.showSaveFilePicker = async (request) => {
      saveRequests.push(request);
      return saveTarget;
    };
  `);
    await t.test('decodes a large clip without playing it', async () => {
      const { compact, large } = await tab.run(`
        const { levelsOf } = await import('/video-edit-silence.js');
        const { encodeSize } = await import('/recording-webm.js');
        const padding = new Uint8Array(56 * 1024 * 1024);
        const mp4 = new Uint8Array([0, 0, 0, 0, 102, 114, 101, 101]);
        new DataView(mp4.buffer).setUint32(0, padding.length + mp4.length);
        const webm = new Uint8Array([0xec, ...encodeSize(padding.length)]);
        const header = fixtureExtension === 'mp4' ? mp4 : webm;
        const source = (file) => (part, signal, bytes) => {
          if (!bytes) throw new Error('Unexpected playback for the waveform');
          return file;
        };
        const signal = new AbortController().signal;
        const part = { audio: true, start: 0, duration: 4200 };
        const analyze = async (file) =>
          [...await levelsOf(part, source(file), signal, () => {})];
        return {
          compact: await analyze(videoFixture),
          large: await analyze(new Blob([videoFixture, header, padding])),
        };
      `);
      assert.ok(compact.some((level) => level > 0.01));
      assert.deepEqual(large, compact);
    });
    await t.test('streams MP4 audio into waveform buckets', async (t) => {
      const result = await tab.run(`
        const { levelsOf } = await import('/video-edit-silence.js');
        const { mp4AudioOf } = await import('/recording-mp4-audio.js');
        const bytes = Uint8Array.fromBase64(${q(waveform)});
        const file = new File([bytes], 'waveform.mp4');
        const { config } = await mp4AudioOf(file);
        const Decoder = globalThis.AudioDecoder;
        const support = await Decoder?.isConfigSupported(config);
        if (!support?.supported) return null;
        const part = { audio: true, start: 0, duration: 121000 };
        const controller = new AbortController();
        const read = async (input) => {
          const source = (part, signal, bytes) => {
            if (!bytes) throw new Error('Unexpected playback for the waveform');
            return input;
          };
          return [...await levelsOf(part, source, controller.signal, () => {})];
        };
        const fragmented = Uint8Array.fromBase64(${q(fragmentedWaveform)});
        return [await read(file), await read(new File([fragmented], 'f.mp4'))];
      `);
      if (!result) {
        t.skip('AAC WebCodecs support is unavailable');
        return;
      }
      const [levels, fragmented] = result;
      assert.deepEqual(fragmented, levels);
      assert.ok(levels[8] < 0.01);
      assert.ok(levels[24] > 0.1);
      assert.ok(levels[25] >= levels[24]);
    });
    await t.test('streams WebM Opus without opening a video', async () => {
      const result = await tab.run(`
        const { levelsOf } = await import('/video-edit-silence.js');
        const audio = new AudioContext();
        const tone = audio.createOscillator();
        const output = audio.createMediaStreamDestination();
        tone.connect(output);
        await audio.resume();
        const recorder = new MediaRecorder(output.stream, {
          mimeType: 'audio/webm;codecs=opus',
        });
        const payload = Promise.withResolvers();
        recorder.ondataavailable = ({ data }) => payload.resolve(data);
        tone.start();
        recorder.start();
        const stop = audio.createOscillator();
        stop.onended = () => recorder.stop();
        stop.start();
        stop.stop(audio.currentTime + 0.5);
        const blob = await payload.promise;
        tone.stop();
        for (const track of output.stream.getTracks()) track.stop();
        await audio.close();
        const file = new File([blob], 'tone.webm');
        const signal = new AbortController().signal;
        const part = { audio: true, start: 0, duration: 121000 };
        const source = (part, signal, bytes) => {
          if (!bytes) throw new Error('Unexpected playback for the waveform');
          return file;
        };
        const levels = await levelsOf(part, source, signal, () => {});
        return { rms: levels[6], peak: levels[7] };
      `);
      assert.ok(result.rms > 0.25);
      assert.ok(result.peak >= result.rms);
    });
    await click(tab, '#recordings-btn');
    await t.test('an upload shows only the thumbnail until Play', async () => {
      await tab.run(`
        window.previewStarts = 0;
        window.importStatuses = [];
        const { player, status } = app.recordings;
        player.addEventListener('play', () => previewStarts++);
        window.importStatusObserver = new MutationObserver(() => {
          importStatuses.push(status.textContent);
        });
        importStatusObserver.observe(status, { childList: true });
      `);
      await transfer(tab, '#recordings-files', ['First clip']);
      await tab.wait(`
        const poster = document.querySelector('.recording-item img');
        return !app.recordings.importing && poster?.naturalWidth > 0;
      `);
      assert.deepEqual(
        await tab.run(`
        const { player } = app.recordings;
        importStatusObserver.disconnect();
        const showedHint = importStatuses.some((text) =>
          text.startsWith('Importing'));
        return [previewStarts, player.checkVisibility(),
          player.hasAttribute('src'), showedHint];
      `),
        [0, false, false, false],
      );
      await click(tab, '.recording-item .recording-poster-play');
      await tab.wait(`
        return previewStarts === 1 && app.recordings.player.checkVisibility();
      `);
      await tab.run('app.recordings.stopPlayback();');
    });
    await transfer(tab, '#recordings-files', ['Second clip']);
    await tab.wait(`
    return document.querySelectorAll('.recording-item').length === 2;
  `);
    const first = await originalOf(tab, 'First clip');
    const second = await originalOf(tab, 'Second clip');
    await t.test('reuses and validates persisted audio analysis', async () => {
      await tab.wait(waveformCached(first));
      const result = await tab.run(`
        const { audioCacheOf, readAudioCache } =
          await import('/recording-audio-cache.js');
        const { recordingApi, recordingSource } =
          await import('/recording-client.js');
        const { levelsOf } = await import('/video-edit-silence.js');
        const meta = await recordingApi().meta({ recording: ${q(first)} });
        const file = recordingSource(meta);
        const part = { entry: meta, localIndex: 0, audio: true, start: 0,
          duration: meta.duration };
        const signal = new AbortController().signal;
        const progress = () => {};
        let streamed = false;
        const sample = () => { streamed = true; };
        const values = await levelsOf(
          part, () => file, signal, progress, sample,
        );
        const reopened = await levelsOf(part, () => {
          throw new Error('A cache hit should not open the video');
        }, signal, progress);
        const kept = await readAudioCache(await audioCacheOf(part, file),
          new Float32Array(values.length));
        const resized = { size: file.size + 1 };
        const cache = await audioCacheOf(part, resized);
        const stale = await readAudioCache(cache,
          new Float32Array(values.length));
        const same = values.every((value, index) =>
          Object.is(value, reopened[index]));
        return { streamed, same, kept, stale };
      `);
      assert.deepEqual(result, {
        streamed: false,
        same: true,
        kept: true,
        stale: false,
      });
    });
    await choose(tab, first, 'properties');
    await tab.wait(`
    return document.querySelector('.recording-properties dl')?.textContent
      .replace(/[\u2068\u2069]/g, '').includes('128 × 72');
  `);
    assert.equal(
      await tab.run(`
      const dialog = document.querySelector('.recording-properties');
      const close = dialog.querySelector('header button');
      const styles = getComputedStyle(dialog.querySelector('dl'));
      return !!close.querySelector('svg') && styles.display === 'grid' &&
        close.getAttribute('aria-label') === 'Close media properties';
    `),
      true,
    );
    await click(tab, '.recording-properties button');
    await tab.wait('return !document.querySelector(".recording-properties");');
    await choose(tab, first, 'properties');
    await tab.wait(
      'return Boolean(document.querySelector(".recording-properties"));',
    );
    for (const type of ['mousePressed', 'mouseReleased']) {
      const point = { type, x: 3, y: 3, button: 'left', clickCount: 1 };
      await browser.request('Input.dispatchMouseEvent', point, tab.sessionId);
    }
    await tab.wait('return !document.querySelector(".recording-properties");');
    await click(tab, `${row(first)} .recording-edit`);
    await tab.wait(
      `return !document.querySelector(${q(edit('body'))})?.hidden;`,
    );
    await set(tab, edit('preview-speed'), '0.75');
    assert.equal(await tab.run('return app.recordings.editor.dirty;'), false);
    await set(tab, edit('preview-speed'), '1');
    await tab.run(`
      const editor = app.recordings.editor;
      const step = Math.floor(editor.duration / 40);
      for (let i = 0; i < 20; i++) {
        const start = i * step * 2;
        editor.newCut({ start, end: start + step });
      }
    `);
    for (const [width, height] of [
      [1024, 600],
      [390, 844],
      [667, 375],
    ]) {
      await browser.request(
        'Emulation.setDeviceMetricsOverride',
        { width, height, deviceScaleFactor: 1, mobile: width < 720 },
        tab.sessionId,
      );
      for (const tool of ['cuts', 'clips', 'picture', 'output']) {
        await click(tab, toolTab(tool));
        const layout = await tab.run(`
          const tab = document.querySelector('[aria-selected=true]' +
            '[data-editor-tab]');
          const panelId = tab.getAttribute('aria-controls');
          const panel = document.getElementById(panelId);
          const editor = document.querySelector('.recording-edit-content');
          const preview = document.querySelector('.recording-edit-visual');
          const cuts = panel.querySelector('[data-edit=cuts]');
          return {
            tab: tab.dataset.editorTab,
            visible: panel.checkVisibility(),
            overflow: editor.scrollHeight - editor.clientHeight,
            panelWidth: panel.scrollWidth - panel.clientWidth,
            preview: Math.round(preview.getBoundingClientRect().height),
            scrolls: cuts?.scrollHeight > cuts?.clientHeight,
          };
        `);
        assert.equal(layout.tab, tool);
        assert.equal(layout.visible, true);
        assert.equal(layout.overflow, 0, JSON.stringify({ width, ...layout }));
        assert.equal(layout.panelWidth, 0);
        assert.ok(layout.preview >= 100);
        if (tool === 'cuts') assert.equal(layout.scrolls, true);
      }
    }
    await browser.request(
      'Emulation.clearDeviceMetricsOverride',
      {},
      tab.sessionId,
    );
    await tab.run(`
      const editor = app.recordings.editor;
      while (editor.history.canUndo) editor.nodes.undo.click();
    `);
    await tab.run(`
      const tab = document.querySelector(${q(toolTab('output'))});
      tab.focus();
      tab.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Home', bubbles: true, cancelable: true,
      }));
    `);
    assert.equal(
      await tab.run(`return document.activeElement.dataset.editorTab;`),
      'cuts',
    );
    await click(tab, toolTab('output'));
    assert.equal(
      await tab.run(`
      const select = document.querySelector('[data-option=quality]');
      const styles = getComputedStyle(select);
      return styles.appearance === 'none' &&
        styles.borderTopWidth === '0px' && styles.borderRadius === '4px' &&
        styles.backgroundPosition.includes('12px') &&
        parseInt(styles.paddingRight, 10) >= 30;
    `),
      true,
    );
    assert.deepEqual(
      await tab.run(`
      const names = ['play', 'undo', 'redo', 'zoom-fit'];
      return names.map((name) => {
        const button = document.querySelector('[data-edit=' + name + ']');
        return [Boolean(button.querySelector('svg')),
          button.getAttribute('aria-label')];
      });
    `),
      [
        [true, 'Play'],
        [true, 'Undo'],
        [true, 'Redo'],
        [true, 'Fit timeline'],
      ],
    );
    await tab.run(`document.querySelector(${q(edit('speed'))}).focus();`);
    for (const type of ['keyDown', 'keyUp']) {
      const key = 'ArrowRight';
      await browser.request(
        'Input.dispatchKeyEvent',
        {
          type,
          key,
          code: key,
          windowsVirtualKeyCode: 39,
        },
        tab.sessionId,
      );
    }
    const speed = await tab.run(`
      const editor = app.recordings.editor;
      return [editor.options.speed, editor.nodes['speed-value'].value];
    `);
    speed[1] = `${speed[1]}`.replace(/[\u2068\u2069]/g, '');
    assert.deepEqual(speed, [1.05, '1.05×']);
    await click(tab, edit('undo'));
    await click(tab, toolTab('clips'));
    await click(tab, edit('add-recording'));
    await click(tab, `${edit('insert-dialog')} [data-id="${second}"]`);
    await tab.wait('return app.recordings.editor.parts.length === 2;');
    await transfer(tab, edit('video-files'), ['Device clip']);
    await tab.wait('return app.recordings.editor.parts.length === 3;');
    assert.equal(
      await tab.run(`
        ${readEntries}
        const part = app.recordings.editor.parts[2];
        const { file } = await media(part.entry.id);
        return !('file' in part) && file.size === videoFixture.size;
      `),
      true,
    );
    await click(tab, `${edit('clips')} li:nth-child(3) button`);
    assert.deepEqual(
      await tab.run(`
    return app.recordings.editor.parts.map((part) => part.name);
  `),
      [
        'First clip',
        `Device clip.${await tab.run('return fixtureExtension;')}`,
        'Second clip',
      ],
    );
    await click(tab, edit('undo'));
    assert.equal(
      await tab.run(`
    return app.recordings.editor.parts[1].name;
  `),
      'Second clip',
    );
    await click(tab, edit('redo'));
    await click(tab, toolTab('cuts'));
    await click(tab, edit('silence'));
    await tab.wait(`
    const editor = app.recordings.editor;
    return editor.draft.cuts.length >= 3 && !editor.tool;
  `);
    await click(tab, toolTab('picture'));
    await option(tab, 'rotation', '90');
    await click(tab, '[data-option="mirror"]');
    await option(tab, 'cropLeft', '25');
    await option(tab, 'aspect', '1:1');
    await option(tab, 'framing', 'fill');
    await click(tab, toolTab('output'));
    await option(tab, 'quality', 'small');
    await option(tab, 'target', '1');
    await option(tab, 'speed', '2');
    const duration = await tab.run(
      `return app.recordings.editor.timeline.duration;`,
    );
    assert.ok(duration > 3000 && duration < 5500, duration);
    await set(tab, edit('scrub'), 0, 'input');
    await click(tab, edit('play'));
    await tab.wait(`
    const frame = document.querySelector(${q(edit('frame'))});
    const video = document.querySelector('.recording-editor video');
    const play = document.querySelector(${q(edit('play'))});
    return !frame.hidden && frame.width === 72 && frame.height === 72 &&
      !video.paused && video.playbackRate === 1 &&
      play.getAttribute('aria-label') === 'Pause';
  `);
    await set(tab, edit('preview-speed'), '1.5');
    assert.deepEqual(
      await tab.run(`
        const { video, options, timeline } = app.recordings.editor;
        const rate = video.playbackRate;
        return [video.paused, rate, options.speed, timeline.duration];
      `),
      [false, 1.5, 2, duration],
    );
    await set(tab, edit('copy-title'), 'Square version', 'input');
    await click(tab, edit('save-as'));
    await tab.wait(`
    return !app.recordings.editor && !app.recordings.selected &&
      document.querySelectorAll('.recording-item').length === 4;
  `);
    const square = await originalOf(tab, 'Square version');
    await tab.wait(waveformCached(square));
    const result = await tab.run(`
    ${readEntries}
    const { videoProperties } = await import('/video-library.js');
    const { meta, file } = await media(${q(square)});
    const signal = new AbortController().signal;
    const picture = await videoProperties(() => file, signal);
    const target = await saveTarget.getFile();
    return { meta, picture, target: target.size, picks: saveRequests };
  `);
    assert.equal(result.picture.width, 72);
    assert.equal(result.picture.height, 72);
    assert.ok(Math.abs(result.picture.duration - duration) < 250);
    assert.ok(result.meta.size <= 1024 * 1024);
    assert.equal(result.target, result.meta.size);
    assert.equal(
      result.picks[0].suggestedName,
      `Square version.${result.meta.extension}`,
    );

    await choose(tab, square, 'rename');
    await set(tab, `${row(square)} .recording-form input`, 'Edited square');
    await tab.run(`document.querySelector('.recording-form:not(.hidden)')
    .requestSubmit();`);
    await tab.wait(`
    return document.querySelector(${q(`${row(square)} .recording-title`)})
      .textContent === 'Edited square';
  `);
    await choose(tab, square, 'attach');
    await tab.wait('return app.pendingOf(app.chat).length === 1;');
    assert.equal(
      await tab.run('return app.pendingOf(app.chat)[0].name;'),
      `Edited square.${result.meta.extension}`,
    );
    const controlsFor = (root) => `
      const note = document.querySelector(${q(root)});
      const video = note?.querySelector('video');
      const controls = note?.querySelector('.video-attachment-controls');
      return video?.readyState >= 2 && !video.controls &&
        !controls.querySelector('input').disabled &&
        controls.querySelector('a[download]').download ===
          ${q(`Edited square.${result.meta.extension}`)};
    `;
    await tab.wait(controlsFor('.pending-video xxii-video-attachment'));
    const preview = await tab.run(`
      const player = document.querySelector('.pending-video video');
      return new URL(player.currentSrc).pathname;
    `);
    assert.equal(
      preview,
      `/recordings/${square}/program.${result.meta.extension}`,
    );
    await tab.run(`
      app.addFiles([new File(['Attached notes'], 'notes.txt')]);
      await app.sendMessage();
    `);
    await tab.wait(chatScript(`return chatConfirmed('');`));
    await tab.wait(controlsFor('.attachments xxii-video-attachment'));
    const toolbar = await tab.run(`
      const note = document.querySelector('.attachments xxii-video-attachment');
      const bar = note.querySelector('.video-attachment-controls');
      const filename = bar.querySelector('a[download]').download;
      const playback = bar.querySelector('.video-playback');
      const [play, seek, stop, fullscreen] = playback.children;
      const center = (node) => {
        const { top, height } = node.getBoundingClientRect();
        return top + height / 2;
      };
      play.focus();
      const frame = note.querySelector('.video-attachment-frame');
      const { borderRadius, outlineStyle } = getComputedStyle(frame);
      const more = bar.querySelector('.video-menu-toggle');
      more.click();
      const menu = document.getElementById(more.getAttribute('aria-controls'));
      const glyphs = [...menu.querySelectorAll('.menu-item svg')]
        .map((icon) => icon.dataset.icon);
      const { canTranscribe } = await import('/speech.js');
      const icons = ['play', 'stop', 'speaker', 'download', 'bookmark'];
      if (canTranscribe()) icons.push('transcript');
      icons.push('expand');
      more.click();
      const box = playback.getBoundingClientRect();
      const picture = frame.getBoundingClientRect();
      const overlay = [seek, stop, fullscreen].every((node) =>
        Math.abs(center(node) - center(play)) < 1) &&
        box.top >= picture.top && box.bottom <= picture.bottom &&
        seek.offsetWidth > box.width / 2;
      seek.focus();
      seek.value = '50';
      seek.dispatchEvent(new Event('input'));
      const style = getComputedStyle(seek);
      const fill = Number(style.getPropertyValue('--range-fill'));
      const track = style.getPropertyValue('--range-track');
      return {
        rectangle: borderRadius === '6px' && outlineStyle === 'none',
        nameShown: note.innerText.includes(filename),
        overlay,
        order: play.querySelector('[data-icon=play]') !== null &&
          stop.querySelector('[data-icon=stop]') !== null &&
          fullscreen.title === 'Enter full screen' &&
          seek.type === 'range' && glyphs.join() === icons.join(),
        progress: style.appearance === 'none' && style.borderWidth === '0px' &&
          style.boxShadow === 'none' &&
          Math.abs(fill - 0.5) < 0.001 &&
          CSS.supports('background-image', track),
      };
    `);
    assert.deepEqual(toolbar, {
      rectangle: true,
      nameShown: false,
      overlay: true,
      order: true,
      progress: true,
    });
    const menus = await tab.run(`
      const video = document.querySelector(
        'xxii-video-attachment[data-attachment]');
      const message = video.closest('.message');
      const file = message.querySelector('.file[data-attachment]');
      const actions = () => [...app.menuElement.querySelectorAll('.menu-item')];
      message.querySelector('.more').click();
      const labels = actions().filter((item) => item.dataset.file);
      app.closeMenu();
      video.dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true, cancelable: true, clientX: 190, clientY: 200,
      }));
      const more = video.querySelector('.video-menu-toggle');
      const menu = document.getElementById(more.getAttribute('aria-controls'));
      const videoItems = [...menu.querySelectorAll('.menu-item')];
      const save = videoItems.find((item) =>
        item.textContent === 'Save video to Recordings');
      save.click();
      file.dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true, cancelable: true, clientX: 190, clientY: 200,
      }));
      const fileItems = actions().map((item) => [
        item.textContent, item.dataset.file, item.querySelector('svg')
          ?.dataset.icon,
      ]);
      const downloadFile = app.downloadFile;
      let downloaded;
      app.downloadFile = (id) => { downloaded = id; };
      try {
        app.menuElement.querySelector('[data-action="download"]').click();
      } finally {
        app.downloadFile = downloadFile;
      }
      return {
        messageFiles: labels.length,
        fileItems, downloaded, fileId: file.dataset.attachment,
      };
    `);
    assert.equal(menus.messageFiles, 0);
    assert.deepEqual(menus.fileItems, [['Download', menus.fileId, 'download']]);
    assert.equal(menus.downloaded, menus.fileId);
    await tab.wait(`return app.localRecordings.size === 5;`);
    assert.equal(
      await tab.run(`
    ${readEntries}
    const { file } = await media(${q(square)});
    const bytes = new Uint8Array(await file.arrayBuffer());
    for (const { id, title } of await listRecordings()) {
      if (id === ${q(square)} || title !== 'Edited square') continue;
      const copy = await media(id);
      const saved = new Uint8Array(await copy.file.arrayBuffer());
      return saved.length === bytes.length &&
        saved.every((value, i) => value === bytes[i]);
    }
    return false;
  `),
      true,
    );

    await click(tab, '#recordings-btn');
    await tab.wait(`return Boolean(document.querySelector(${q(row(first))}));`);
    await choose(tab, first, 'edit');
    await tab.wait(
      `return !document.querySelector(${q(edit('body'))})?.hidden;`,
    );
    await click(tab, toolTab('output'));
    await option(tab, 'output', 'audio');
    await set(tab, edit('copy-title'), 'Audio extract', 'input');
    await click(tab, edit('save'));
    await tab
      .wait(
        `
    return !app.recordings.editor &&
      document.querySelectorAll('.recording-item').length === 6;
  `,
      )
      .catch(async (error) => {
        const status = await tab.run(`
        const editor = app.recordings.editor;
        return {
          status: editor?.nodes.status.textContent,
          validation: editor?.nodes.validation.textContent,
          format: editor?.format,
          saving: Boolean(editor?.saving),
        };
      `);
        throw new Error(JSON.stringify(status), { cause: error });
      });
    const audio = await originalOf(tab, 'Audio extract');
    const sound = await tab.run(`
    ${readEntries}
    const { videoProperties } = await import('/video-library.js');
    const { meta, file } = await media(${q(audio)});
    const signal = new AbortController().signal;
    const data = await videoProperties(() => file, signal);
    return { mime: meta.mime, width: data.width, audio: data.audio };
  `);
    assert.match(sound.mime, /^audio\//);
    assert.equal(sound.width, 0);
    assert.equal(sound.audio, true);
    await t.test('imports an external video for local editing', async () => {
      await tab.run(`
        const storage = await navigator.storage.getDirectory();
        const opt = { create: true };
        const other = await storage.getDirectoryHandle('external', opt);
        const name = 'Disk video.' + fixtureExtension;
        const handle = await other.getFileHandle(name, {create:true});
        await videoFixture.stream().pipeTo(await handle.createWritable());
        window.diskSource = handle;
      `);
      await tab.run(`
        const data = new DataTransfer();
        data.items.add(await diskSource.getFile());
        const input = document.querySelector('#recordings-files');
        input.files = data.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      `);
      await tab.wait(`
        return [...document.querySelectorAll('.recording-title')]
          .some((title) => title.textContent === 'Disk video');
      `);
      const id = await tab.run(`
        return [...document.querySelectorAll('.recording-title')]
          .find((title) => title.textContent === 'Disk video')
          .closest('.recording-item').dataset.id;
      `);
      const copied = await tab.run(`
        ${readEntries}
        const { file, meta } = await media(${q(id)});
        const digest = async (blob) => {
          const bytes = await blob.arrayBuffer();
          return Array.from(new Uint8Array(
            await crypto.subtle.digest('SHA-256', bytes)
          ));
        };
        const expected = await digest(await diskSource.getFile());
        window.originalDigest = expected;
        const actual = await digest(file);
        return {
          equal: JSON.stringify(actual) === JSON.stringify(expected),
          hasExternal: 'external' in meta,
          hasSegments: 'segments' in meta,
        };
      `);
      assert.deepEqual(copied, {
        equal: true,
        hasExternal: false,
        hasSegments: false,
      });
      await choose(tab, id, 'edit');
      await tab.wait(
        `return !document.querySelector(${q(edit('body'))})?.hidden;`,
      );
      const source = await tab.run(`
        const part = app.recordings.editor.parts[0];
        return [part.entry.id, 'file' in part];
      `);
      assert.deepEqual(source, [id, false]);
      await tab.run('await app.recordings.editor.waveformJob?.done;');
      await click(tab, edit('close'));
      await tab.wait('return !app.recordings.editor;');
      await choose(tab, id, 'delete');
      await tab.wait(`return !document.querySelector(${q(row(id))});`);
      const preserved = await tab.run(`
        const original = await diskSource.getFile();
        const digest = await crypto.subtle.digest('SHA-256',
          await original.arrayBuffer());
        return Array.from(new Uint8Array(digest));
      `);
      assert.deepEqual(preserved, await tab.run('return originalDigest;'));
    });
  },
);
