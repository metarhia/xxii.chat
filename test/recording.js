'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');

const harness = require('./harness.js');

const { startCall, waitFor } = require('./fixtures/media-call.js');
const { chatScript } = require('./fixtures/chat-tab.js');
const { open, stairsOf } = require('./recording-edit-fixture.js');

const { MEDIA_FLAGS, launch, startCallServer, stopRecording, CALL_FLAGS } =
  harness;

const RECORD_MS = 5000;
const TAIL_MS = 80;
const FRAME_MS = 100;
const DURATION_SLACK_MS = 1000;
const PACKET_MS = 60;
const HOLE_MS = 40;
const FIELDS = [
  'people',
  'maxSpeakers',
  'screen',
  'placement',
  'cameraSize',
  'cameraShape',
  'cameraVertical',
  'cameraHorizontal',
  'others',
  'othersPosition',
  'audio',
  'includeMe',
  'screenAudio',
  'names',
  'noVideo',
  'quality',
  'background',
  'image',
];

const storedScript = (wanted = '') => `
  const { items } = await app.api.recordingstore.list();
  const ids = items.map(({ id }) => id);
  const id = ${JSON.stringify(wanted)} || ids[0];
  const meta = await app.api.recordingstore.meta({ recording: id });
  const base = '/recordings/' + id + '/';
  const program = await fetch(base + 'program.' + meta.extension, {
    headers: { Range: 'bytes=0-15' },
  });
  const size = Number(program.headers.get('content-range')?.split('/').at(-1));
  const head = new Uint8Array(await program.arrayBuffer());
  const response = await fetch(base + 'poster.jpg');
  const poster = new Uint8Array(await response.arrayBuffer());
  return {
    ids,
    meta,
    size,
    statuses: [program.status, response.status],
    head: Array.from(head),
    poster: poster.length,
    jpeg: Array.from(poster.subarray(0, 2)),
  };`;

const playScript = (url, sample = null) => `
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'auto';
  video.src = ${JSON.stringify(url)};
  document.body.append(video);
  await new Promise((resolve, reject) => {
    video.onloadedmetadata = resolve;
    video.onerror = () => reject(new Error('video error ' + video.error?.code));
    setTimeout(() => reject(new Error('metadata timeout')), 15000);
  });
  const duration = video.duration;
  const width = video.videoWidth;
  const height = video.videoHeight;
  video.currentTime = Math.min(1, duration / 2);
  const seeked = await new Promise((resolve) => {
    video.onseeked = () => resolve(true);
    setTimeout(() => resolve(false), 8000);
  });
  const sample = ${JSON.stringify(sample)};
  const pixels = [];
  if (sample) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    context.drawImage(video, 0, 0);
    for (const [x, y] of sample) {
      pixels.push([...context.getImageData(x, y, 1, 1).data].slice(0, 3));
    }
  }
  video.remove();
  return { duration, width, height, seeked, pixels };`;

const fetchScript = (url) => `
  const full = await fetch(${JSON.stringify(url)});
  const bytes = (await full.arrayBuffer()).byteLength;
  const part = await fetch(${JSON.stringify(url)}, {
    headers: { Range: 'bytes=0-9' },
  });
  const partBytes = (await part.arrayBuffer()).byteLength;
  const missing = await fetch('/recordings/none/program.mp4');
  const named = ${JSON.stringify(url)} + '?download=1&name=a.mp4';
  const download = await fetch(named);
  return {
    full: [full.status, full.headers.get('content-type'), bytes,
      full.headers.get('accept-ranges')],
    part: [part.status, part.headers.get('content-range'), partBytes],
    missing: missing.status,
    disposition: download.headers.get('content-disposition'),
  };`;

const clustersScript = (id, extension) => `
  const url = ${JSON.stringify(`/recordings/${id}/program.${extension}`)};
  const reply = await fetch(url);
  if (!reply.ok) throw new Error('Recording is unavailable');
  const bytes = new Uint8Array(await reply.arrayBuffer());
  const times = [];
  for (let i = 0; i < bytes.length - 16; i++) {
    const isCluster = bytes[i] === 0x1f && bytes[i + 1] === 0x43 &&
      bytes[i + 2] === 0xb6 && bytes[i + 3] === 0x75;
    if (!isCluster) continue;
    let at = i + 4;
    const length = Math.clz32(bytes[at]) - 23;
    at += length;
    if (bytes[at] !== 0xe7) continue;
    const size = bytes[at + 1] & 0x7f;
    let value = 0;
    for (let k = 0; k < size; k++) value = value * 256 + bytes[at + 2 + k];
    times.push(value);
  }
  return times;`;

const audioScript = (id, extension) => `
  const url = ${JSON.stringify(`/recordings/${id}/program.${extension}`)};
  const reply = await fetch(url);
  if (!reply.ok) throw new Error('Recording is unavailable');
  const file = await reply.blob();
  const { demuxFile } = await import('/recording-edit-demux.js');
  const { signal } = new AbortController();
  const { samples } = (await demuxFile(file, signal)).audio;
  const duration = (samples.at(-1).time - samples[0].time) / 1000000;
  const context = new AudioContext();
  const buffer = await context.decodeAudioData(await file.arrayBuffer());
  const data = buffer.getChannelData(0);
  let peak = 0;
  for (const value of data) peak = Math.max(peak, Math.abs(value));
  await context.close();
  const channels = buffer.numberOfChannels;
  return { duration, decoded: buffer.duration, peak, channels };`;

const CHOSEN = `
  const { FORMATS } = await import('/recorder.js');
  const found = FORMATS.find((format) =>
    MediaRecorder.isTypeSupported(format.mime));
  return found ? found.mime : '';`;

test(
  'scenario 13: record 5 s, the file is done, the player loads it',
  { timeout: 240000 },
  async (t) => {
    await startCallServer(t);
    const browser = await launch(t, CALL_FLAGS);
    const call = await startCall(t, browser);
    const left = call.left;
    const right = call.right;
    const run = (body) => harness.run(browser, left, body);
    await browser.request('Page.bringToFront', {}, left);
    assert.equal(
      await run(`return document.querySelector('.call-recording').
        classList.contains('hidden');`),
      true,
    );
    await run(
      `document.querySelector('.call-controls [data-action=more]').click();
      document.querySelector('.call-bar-menu [data-action=record-panel]')
        .click(); return true;`,
    );
    const names = await run(
      `const panel = document.querySelector('.call-record');
      if (!panel.hasAttribute('data-open')) throw new Error('panel closed');
      return Array.from(panel.querySelectorAll('[data-record]'))
        .map((control) => control.dataset.record)
        .filter((name) => !name.startsWith('recording'));`,
    );
    assert.deepEqual(names, FIELDS);
    await run(
      `const fields = { quality: '720p30', people: 'grid',
        screen: 'screenSpeaker', placement: 'strip', cameraShape: 'circle',
        cameraSize: 'l', cameraHorizontal: 'left', cameraVertical: 'top',
        background: '#00ff80' };
      for (const [name, value] of Object.entries(fields)) {
        const select = document.querySelector('.call-record [data-record=' +
          name + ']');
        select.value = value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }`,
    );
    await harness.gesture(
      browser,
      left,
      `document.querySelector('.call-record [data-action=capture-local]')
        .click();`,
    );
    await harness.wait(
      browser,
      left,
      `const canvas = document.querySelector('.record-preview canvas');
      const [screen, camera] = app.callStage.recording.compositor.tiles;
      return canvas?.width === 1280 && canvas.height === 720 &&
        camera?.width > 0 && camera.radius === camera.width / 2 &&
        camera.x === 0 && camera.y === 0 &&
        camera.x + camera.width <= screen.x;`,
    );
    const sample = await run(`const camera = app.callStage.recording
      .compositor.tiles[1];
      return [[camera.x + 3, camera.y + 3],
        [camera.x + camera.width / 2, camera.y + camera.height / 2]];`);
    const stateText = await run(
      `return document.querySelector('.record-state').textContent;`,
    );
    assert.equal(stateText, 'not recording');

    await run(
      `document.querySelector('.call-controls [data-action=record]')
        .click(); return true;`,
    );
    await harness.wait(
      browser,
      left,
      `return app.callStage.recording.recorder?.state === 'recording';`,
    );
    const noticed = `const note = document.querySelector('.call-recording');
      const text = note.textContent.replace(/[\\u2068\\u2069]/g, '');
      return !note.classList.contains('hidden') &&
        text === '● @alex recording';`;
    const own = `const note = document.querySelector('.call-recording');
      const text = note.textContent.replace(/[\\u2068\\u2069]/g, '');
      return !note.classList.contains('hidden') &&
        /^● \\d\\d:\\d\\d · [\\d.]+ (B|KB|MB)$/.test(text);`;
    await waitFor(browser, left, own);
    await waitFor(browser, right, noticed);
    const announced = await harness.run(
      browser,
      right,
      `return document.getElementById('call-announcements').textContent;`,
    );
    assert.ok(
      announced
        .replace(/[\u2068\u2069]/g, '')
        .includes('alex started recording'),
      announced,
    );

    await delay(RECORD_MS);
    const control = await run(
      `const button = document.querySelector(
        '.call-controls [data-action=record]');
      return {
        text: button.textContent,
        indicator: document.querySelector('.call-recording').textContent,
        pressed: button.getAttribute('aria-pressed'),
        state: document.querySelector('.record-state').textContent,
        active: app.callStage.recording.recorder.activeMs,
      };`,
    );
    assert.equal(control.text, 'stop');
    const plain = (text) => `${text}`.replace(/[\u2068\u2069]/g, '');
    assert.match(plain(control.indicator), /^● \d\d:\d\d · [\d.]+ (B|KB|MB)$/);
    assert.equal(control.pressed, 'true');
    assert.match(plain(control.state), /^recording · \d\d:\d\d · /);
    assert.ok(control.active >= RECORD_MS, `active ${control.active}`);
    await run(`
      const { recorder } = app.callStage.recording;
      const stop = recorder.stop.bind(recorder);
      recorder.stop = (extra) => {
        window.clicked = recorder.activeMs;
        return stop(extra);
      };`);
    await stopRecording(browser, left);
    await harness.wait(
      browser,
      left,
      `return app.callStage.recording.isActive === false;`,
      20000,
    );
    const quiet = `return document.querySelector('.call-recording')
      .classList.contains('hidden');`;
    await waitFor(browser, left, quiet);
    await waitFor(browser, right, quiet);

    const alive = `return app.callSession.phase === 'joined' &&
      app.callSession.linkCount === 1 &&
      app.callStage.media.cameraTrack.readyState === 'live';`;
    await waitFor(browser, left, alive);
    await waitFor(browser, right, alive);

    const stored = await run(storedScript());
    const chosen = await run(CHOSEN);
    assert.equal(stored.ids.length, 1);
    assert.deepEqual(stored.statuses, [206, 200]);
    assert.equal(stored.meta.state, 'done');
    assert.ok(stored.meta.size > 0);
    assert.equal(stored.meta.size, stored.size);
    assert.equal(stored.meta.mime, chosen);
    assert.ok(chosen.startsWith('video/'), chosen);
    assert.equal(stored.meta.id, stored.ids[0]);
    const general = await harness.general();
    assert.equal(stored.meta.chat, general);
    assert.equal(stored.meta.chatName, '!Chat');
    assert.equal(stored.meta.call, await run('return app.callSession.call;'));
    assert.ok(stored.meta.stopped >= stored.meta.started + RECORD_MS);
    assert.ok(stored.meta.duration >= RECORD_MS);
    const elapsed = stored.meta.stopped - stored.meta.started;
    assert.ok(stored.meta.duration <= elapsed);
    const isWhole = ({ duration }) =>
      Math.abs(duration * 1000 - stored.meta.duration) <= DURATION_SLACK_MS;
    assert.deepEqual(stored.meta.people.toSorted(), ['alex', 'bob']);
    assert.equal(stored.meta.options.quality, '720p30');
    assert.equal(stored.meta.options.people, 'grid');
    assert.equal(stored.meta.folder, undefined);
    assert.ok(stored.meta.title.startsWith('!Chat 20'));
    assert.deepEqual(stored.jpeg, [0xff, 0xd8]);
    assert.ok(stored.poster > 0);
    t.diagnostic(
      `${stored.meta.mime}, ${stored.size} bytes, ` +
        `${stored.meta.duration} ms, state ${stored.meta.state}`,
    );
    if (stored.meta.extension === 'mp4') {
      const ftyp = String.fromCharCode(...stored.head.slice(4, 8));
      assert.equal(ftyp, 'ftyp');
    } else {
      assert.deepEqual(stored.head.slice(0, 4), [0x1a, 0x45, 0xdf, 0xa3]);
    }

    const sound = await run(audioScript(stored.meta.id, stored.meta.extension));
    t.diagnostic(
      `audio: ${sound.duration} s, decoded ${sound.decoded} s, ` +
        `${sound.channels} channels, peak ${sound.peak}`,
    );
    const clicked = await run('return window.clicked;');
    const ended = sound.duration * 1000 + PACKET_MS;
    const text = `audio ${ended} ms for a click at ${clicked} ms`;
    t.diagnostic(text);
    assert.ok(ended >= clicked - HOLE_MS, text);
    assert.ok(ended <= stored.meta.duration + PACKET_MS + HOLE_MS, text);
    assert.ok(sound.peak > 0.02, `peak ${sound.peak}`);
    const file = `program.${stored.meta.extension}`;
    const url = `/recordings/${stored.meta.id}/${file}`;
    const played = await run(playScript(url, sample));
    const [corner, center] = played.pixels;
    assert.ok(
      corner[0] < 20 && corner[1] > 235 && Math.abs(corner[2] - 128) < 20,
      `circle corner ${corner}`,
    );
    assert.ok(center.some((value, i) => Math.abs(value - corner[i]) > 20));
    assert.ok(isWhole(played), `video ${played.duration} s`);
    assert.equal(played.width, 1280);
    assert.equal(played.height, 720);
    t.diagnostic(`player: ${played.duration} s, seeked ${played.seeked}`);
    const fetched = await run(fetchScript(url));
    assert.deepEqual(fetched.full, [
      200,
      stored.meta.mime,
      stored.size,
      'bytes',
    ]);
    assert.deepEqual(fetched.part, [206, `bytes 0-9/${stored.size}`, 10]);
    assert.equal(fetched.missing, 404);
    assert.ok(fetched.disposition.startsWith('attachment; filename="a.mp4"'));

    const stopped = chatScript(`const cards = chatEntries('recording');
      return cards.length === 1 && typeof cards[0].stopped === 'number';`);
    await waitFor(browser, left, stopped);
    const record = await run(
      chatScript(`const cards = chatEntries('recording');
      return { count: cards.length, ...cards[0], peer: app.userId };`),
    );
    assert.equal(record.count, 1);
    assert.equal(record.chat, general);
    assert.equal(record.nick, 'alex');
    assert.equal(record.author, record.peer);
    assert.equal(record.call, await run('return app.callSession.call;'));
    assert.ok(record.stopped >= record.timestamp + RECORD_MS);
    await waitFor(
      browser,
      left,
      `return Array.from(document.querySelectorAll('.recording-card'))
        .some((card) =>
          /^● @alex recorded \\d+ min▶ watch$/.test(
            card.textContent.replace(/[\\u2068\\u2069]/g, ''),
          ));`,
    );
    await waitFor(browser, right, stopped);
    assert.deepEqual(browser.errors, []);
  },
);

const SETUP = `
  const { Compositor } = await import('/compositor.js');
  const { Mixer } = await import('/mixer.js');
  const { Recorder, RecordingWriter, FORMATS } = await import('/recorder.js');
  const { QUALITIES } = await import('/layout.js');
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 360;
  const context = canvas.getContext('2d');
  let step = 0;
  setInterval(() => {
    context.fillStyle = 'hsl(' + (step++ * 9 % 360) + ' 80% 50%)';
    context.fillRect(0, 0, 640, 360);
  }, 20);
  const audio = new AudioContext();
  const oscillator = audio.createOscillator();
  const destination = audio.createMediaStreamDestination();
  oscillator.connect(destination);
  oscillator.start();
  window.list = [{
    endpoint: 'ada:1', nick: 'ada', local: false, optOut: false,
    camera: canvas.captureStream(30).getVideoTracks()[0], screen: null,
    mic: destination.stream.getAudioTracks()[0], screenAudio: null,
    level: 0, speaking: false,
  }];
  window.record = async (extension, id, stall = 0) => {
    const options = { quality: '720p30', people: 'grid', screen: 'off' };
    const members = () => window.list;
    const compositor = new Compositor({ members, options: () => options });
    compositor.start();
    const mixer = new Mixer({
      members, options: () => options, onScreen: () => compositor.onScreen,
    });
    mixer.start();
    const writer = new RecordingWriter();
    const formats = FORMATS.filter((format) => format.extension === extension);
    let clicked = 0;
    let waited = 0;
    class Recording extends MediaRecorder {
      pause() {
        waited += performance.now() - clicked;
        super.pause();
      }
      stop() {
        waited += performance.now() - clicked;
        super.stop();
      }
    }
    const recorder = new Recorder({
      compositor, mixer, writer, quality: QUALITIES['720p30'], formats,
      Recording,
    });
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    await recorder.start({
      id, title: 'test', chat: app.chat, chatName: app.chatName(), call: '',
      started: Date.now(), options, people: ['ada'],
    });
    const started = performance.now();
    await wait(1000);
    let stalled = 0;
    if (stall) {
      await mixer.context.suspend();
      const from = mixer.context.currentTime * 1000 - performance.now();
      await wait(stall);
      await mixer.context.resume();
      const clock = mixer.context.currentTime;
      while (mixer.context.currentTime === clock) await wait(1);
      stalled = from + performance.now() - mixer.context.currentTime * 1000;
    }
    await wait(1000);
    clicked = performance.now();
    recorder.pause();
    const paused = clicked;
    while (!waited) await wait(50);
    await wait(1500);
    const resumed = performance.now();
    recorder.resume();
    await wait(2000);
    clicked = performance.now();
    const active = clicked - resumed + paused - started;
    const meta = await recorder.stop({ people: ['ada', 'late'] });
    compositor.stop();
    mixer.stop();
    writer.stop();
    const { state, error } = recorder;
    return { meta, state, error: String(error), active, waited, stalled };
  };
  return true;`;

for (const extension of ['mp4', 'webm']) {
  test(
    `recording ${extension}: pause leaves no gap and the duration is set`,
    { timeout: 120000 },
    async (t) => {
      await startCallServer(t);
      const browser = await launch(t, MEDIA_FLAGS);
      const session = await harness.openPerson(t, browser, 'ada');
      const run = (body) => harness.run(browser, session, body);
      await harness.wait(
        browser,
        session,
        `return Boolean(navigator.serviceWorker.controller &&
          app.deviceId && app.api?.recordingstore?.open);`,
      );
      await run(SETUP);
      const id = `${extension}-test`;
      const result = await run(
        `return await window.record(
          ${JSON.stringify(extension)}, ${JSON.stringify(id)});`,
      );
      assert.equal(result.state, 'stopped');
      assert.equal(result.error, 'null');
      assert.equal(result.meta.state, 'done');
      const stored = await run(storedScript(id));
      assert.deepEqual(stored.statuses, [206, 200]);
      assert.equal(stored.meta.extension, extension);
      assert.equal(stored.meta.size, stored.size);
      assert.deepEqual(stored.meta.people, ['ada', 'late']);
      const { active, waited } = result;
      const away = Math.abs(stored.meta.duration - active - waited);
      const text = `${stored.meta.duration} for ${active} and ${waited} ms`;
      assert.ok(waited >= 2 * TAIL_MS && away <= FRAME_MS, text);
      const waiting = 'return !!navigator.serviceWorker.controller;';
      await harness.wait(browser, session, waiting);
      const url = `/recordings/${id}/program.${extension}`;
      const played = await run(playScript(url));
      t.diagnostic(
        `${stored.meta.mime}: ${stored.meta.duration} ms stored, ` +
          `${played.duration} s in the player, seeked ${played.seeked}`,
      );
      assert.ok(Number.isFinite(played.duration));
      const length = played.duration * 1000;
      const wrong = Math.abs(length - stored.meta.duration);
      assert.ok(wrong <= FRAME_MS, `${length} for ${stored.meta.duration} ms`);
      if (extension === 'webm') {
        assert.deepEqual(stored.head.slice(0, 4), [0x1a, 0x45, 0xdf, 0xa3]);
        const times = await run(clustersScript(id, extension));
        assert.ok(times.length >= 3, `${times}`);
        const last = times.at(-1);
        assert.ok(last <= stored.meta.duration + 300, `last cluster ${last}`);
        assert.ok(last >= 2500, `last cluster ${last}`);
      }
      assert.deepEqual(browser.errors, []);
    },
  );
}

const STEP_MS = 10;
const STALL_MS = 700;
const LEAD_MS = 80;

const placedScript = (url) => `
  const file = await (await fetch(${JSON.stringify(url)})).blob();
  const { demuxFile } = await import('/recording-edit-demux.js');
  const { signal } = new AbortController();
  const { audio } = await demuxFile(file, signal);
  const context = new OfflineAudioContext(1, 1, 48000);
  const sound = await context.decodeAudioData(await file.arrayBuffer());
  const data = sound.getChannelData(0);
  let quiet = 0;
  let longest = 0;
  for (let at = 4800; at < data.length - 4800; at += 480) {
    const part = data.subarray(at, at + 480);
    const isQuiet = part.every((value) => Math.abs(value) < 0.02);
    quiet = isQuiet ? quiet + 10 : 0;
    longest = Math.max(longest, quiet);
  }
  const { samples } = audio;
  const last = (samples.at(-1).time - samples[0].time) / 1000;
  const decoded = sound.duration * 1000;
  return { last, decoded, longest };`;

for (const extension of ['mp4', 'webm']) {
  test(
    `recording ${extension}: lost sound becomes silence of its length`,
    { timeout: 120000 },
    async (t) => {
      await startCallServer(t);
      const browser = await launch(t, MEDIA_FLAGS);
      const session = await harness.openPerson(t, browser, 'ada');
      const run = (body) => harness.run(browser, session, body);
      const ready = `return Boolean(navigator.serviceWorker.controller &&
        app.deviceId && app.api?.recordingstore?.open);`;
      await harness.wait(browser, session, ready);
      await run(SETUP);
      const id = `${extension}-stall`;
      const args = `'${extension}', '${id}', ${STALL_MS}`;
      const result = await run(`return window.record(${args});`);
      assert.equal(result.error, 'null');
      const url = `/recordings/${id}/program.${extension}`;
      const sound = await run(placedScript(url));
      t.diagnostic(JSON.stringify({ ...sound, stalled: result.stalled }));
      const { last, decoded, longest } = sound;
      const lead = extension === 'mp4' ? LEAD_MS : 0;
      const away = Math.abs(decoded + lead - last - PACKET_MS);
      assert.ok(away <= 2, `${decoded} for ${last}`);
      const wrong = Math.abs(longest - result.stalled);
      const text = `${longest} ms of silence for ${result.stalled} ms`;
      assert.ok(wrong <= HOLE_MS + 2 * STEP_MS, text);
    },
  );
}

const PITCHES = { first: 0, last: 4, paused: 8, after: 12, end: 16 };

const recordScript = (extension, body, buffer = 0, broken = 0) => `
  const { Recorder, FORMATS } = await import('/recorder.js');
  const { QUALITIES } = await import('/layout.js');
  const { demuxFile } = await import('/recording-edit-demux.js');
  const formats = FORMATS.filter((format) =>
    format.extension === ${JSON.stringify(extension)});
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const block = (ms) => {
    const until = performance.now() + ms;
    while (performance.now() < until);
  };
  const Native = window.MediaStreamTrackProcessor;
  const [size, broken] = [${buffer}, ${broken}];
  window.MediaStreamTrackProcessor = class {
    constructor(options) {
      const maxBufferSize = size || options.maxBufferSize;
      const { readable } = new Native({ ...options, maxBufferSize });
      let left = broken || Infinity;
      const transform = (chunk, controller) => {
        if (left-- > 0) return controller.enqueue(chunk);
        chunk.close();
        throw new Error('sound broke');
      };
      this.readable = broken
        ? readable.pipeThrough(new TransformStream({ transform }))
        : readable;
    }
  };
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 180;
  const context = canvas.getContext('2d');
  const painter = setInterval(() => {
    context.fillStyle = 'hsl(' + performance.now() % 360 + ' 80% 50%)';
    context.fillRect(0, 0, 320, 180);
  }, 30);
  const audio = new AudioContext({ sampleRate: 48000 });
  await audio.resume();
  const oscillator = audio.createOscillator();
  const output = audio.createMediaStreamDestination();
  oscillator.connect(output);
  const tone = (step) => { oscillator.frequency.value = 500 + 100 * step; };
  oscillator.start();
  const chunks = [];
  const done = async () => ({ state: 'done' });
  const writer = {
    open: done, pause: done, resume: done, poster: done, close: done,
    abort: async () => ({ state: 'interrupted' }),
    write: async (id, chunk) => void chunks.push(chunk),
  };
  const recorder = new Recorder({
    compositor: { track: canvas.captureStream(30).getVideoTracks()[0], canvas },
    mixer: { track: output.stream.getAudioTracks()[0] },
    writer, quality: QUALITIES['720p30'], formats,
  });
  const marks = {};
  const { close } = AudioData.prototype;
  const captured = [];
  AudioData.prototype.close = function() {
    captured.push([this.timestamp / 1000, this.duration / 1000]);
    close.call(this);
  };
  const capturedIn = (from, to) => captured.reduce((sum, [time, length]) =>
    sum + (time >= from && time < to ? length : 0), 0);
  try {
    tone(0);
    await wait(200);
    await recorder.start({
      id: 'x', title: 'x', chat: app.chat, chatName: 'x', call: '',
      started: Date.now(), options: {}, people: [],
    });
    ${body}
    const clicked = recorder.activeMs;
    const meta = await recorder.stop();
    const file = new Blob(chunks);
    const media = await demuxFile(file, new AbortController().signal);
    const { samples, sound } = media.audio;
    const times = samples.map(({ time }) => time / 1000);
    const steps = times.slice(1).map((time, i) => time - times[i]);
    return {
      clicked, marks: Object.entries(marks).map(([name, [from, to]]) =>
        [name, capturedIn(from, to), to - from]),
      taken: capturedIn(0, Infinity),
      state: meta.state, error: recorder.error?.message ?? '',
      lost: recorder.lostSound, active: recorder.activeMs, steps,
      length: times.length * sound.spans[0] / 1000,
      video: media.video.samples.at(-1).time / 1000,
      stairs: await (${stairsOf})(file, 20, 480),
    };
  } finally {
    window.MediaStreamTrackProcessor = Native;
    AudioData.prototype.close = close;
    clearInterval(painter);
    await audio.close();
  }`;

const KEPT = 100;

const lengthOf = ({ stairs }, step) =>
  stairs.filter(([, found]) => found === step).length * 5;

const isEven = ({ steps }) => steps.every((step) => Math.abs(step - 60) < 2);

const TURNS = `
  await wait(1000);
  tone(${PITCHES.last});
  marks.last = [performance.now()];
  await wait(100);
  block(150);
  marks.last.push(performance.now());
  recorder.pause();
  await wait(150);
  tone(${PITCHES.paused});
  await wait(500);
  tone(${PITCHES.after});
  await wait(60);
  block(300);
  recorder.resume();
  marks.after = [performance.now()];
  await wait(1000);
  tone(${PITCHES.end});
  marks.end = [performance.now()];
  marks.after.push(...marks.end);
  await wait(100);
  block(150);
  marks.end.push(performance.now());`;

const FREEZE = `
  await wait(5000);
  const now = performance.now.bind(performance);
  tone(${PITCHES.last});
  performance.now = () => now() + 400000;
  while (!recorder.error) await wait(20);
  await wait(300);
  await recorder.stop();
  delete performance.now;`;

test(
  'a recorder writes all sound up to its ends and none of a pause',
  { timeout: 120000 },
  async (t) => {
    const run = await open(t);
    for (const extension of ['mp4', 'webm']) {
      await t.test(`${extension} pause`, async (t) => {
        const result = await run(recordScript(extension, TURNS));
        const lengths = Object.entries(PITCHES).map(([name, step]) => [
          name,
          lengthOf(result, step),
        ]);
        t.diagnostic(JSON.stringify({ lengths, marks: result.marks }));
        const { paused, ...ends } = Object.fromEntries(lengths);
        assert.equal(paused, 0);
        const slack = HOLE_MS + PACKET_MS / 3;
        for (const [name, captured, asked] of result.marks) {
          const found = ends[name];
          const text = `${name}: ${found} ms, ${captured} of ${asked} captured`;
          assert.ok(captured > 0 && found >= captured - slack, text);
          assert.ok(found + result.lost >= asked - slack, text);
          assert.ok(found <= asked + slack, text);
        }
        assert.ok(isEven(result), `${result.steps}`);
      });
      await t.test(`${extension} failure of the sound`, async () => {
        const body = `while (!recorder.error) await wait(50);`;
        const result = await run(recordScript(extension, body, 0, KEPT));
        assert.equal(result.state, 'done');
        assert.equal(result.error, 'sound broke');
        const missing = KEPT * STEP_MS - lengthOf(result, 0);
        const lead = extension === 'mp4' ? LEAD_MS : 0;
        const rest = lead + PACKET_MS + PACKET_MS / 3;
        assert.ok(missing >= -STEP_MS && missing <= rest, `${missing} ms`);
      });
      await t.test(`${extension} long freeze`, async (t) => {
        const result = await run(recordScript(extension, FREEZE));
        const { error, state, active, video, length } = result;
        t.diagnostic(JSON.stringify({ active, video, length }));
        assert.equal(state, 'done');
        assert.equal(error, 'The device stood still for too long');
        assert.ok(active >= 2000 && active <= 5500, `${active} ms`);
        assert.ok(video <= active && video >= active - 1000, `${video} ms`);
        assert.ok(length <= active + 2 * PACKET_MS, `${length} ms`);
        assert.ok(lengthOf(result, PITCHES.last) === 0);
      });
      await t.test(`${extension} overflow of the buffer`, async (t) => {
        const body = `await wait(500); block(1500); await wait(1000);`;
        const result = await run(recordScript(extension, body, 50));
        const { lost, active, clicked, length, taken } = result;
        t.diagnostic(JSON.stringify({ lost, active, clicked, length, taken }));
        assert.equal(result.error, '');
        assert.ok(lost > 0);
        const wrong = Math.abs(lost - (clicked - taken));
        assert.ok(wrong <= 2 * HOLE_MS, `${lost} of ${clicked}, ${taken} kept`);
        assert.ok(Math.abs(length - active) <= 120, `${length} for ${active}`);
        assert.ok(isEven(result), `${result.steps}`);
      });
    }
  },
);

const lastScript = (points) => `
  const { recordingApi } = await import('/recording-client.js');
  const { items: [{ id }] } = await recordingApi().list();
  const meta = await recordingApi().meta({ recording: id });
  const url = '/recordings/' + id + '/program.' + meta.extension;
  const video = document.createElement('video');
  video.muted = true;
  video.src = url;
  await new Promise((resolve) => { video.onloadeddata = resolve; });
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const context = canvas.getContext('2d');
  const shown = [];
  for (const back of [500, 300, 200, 100, 50, 0]) {
    const sought = new Promise((resolve) => { video.onseeked = resolve; });
    video.currentTime = video.duration - back / 1000;
    await sought;
    context.drawImage(video, 0, 0);
    shown.push(${JSON.stringify(points)}.map(([x, y]) =>
      [...context.getImageData(x, y, 1, 1).data].slice(0, 3)));
  }
  const { demuxFile } = await import('/recording-edit-demux.js');
  const file = await (await fetch(url)).blob();
  const media = await demuxFile(file, new AbortController().signal);
  const lastOf = ({ samples }) => samples.at(-1).time / 1000;
  const ends = { video: lastOf(media.video), audio: lastOf(media.audio) };
  return { shown, ends, state: meta.state, duration: meta.duration };`;

const callRecording = async (t) => {
  await startCallServer(t);
  const browser = await launch(t, CALL_FLAGS);
  const { left } = await startCall(t, browser);
  const run = (body) => harness.run(browser, left, body);
  const wait = (body) => harness.wait(browser, left, body, 20000);
  await browser.request('Page.bringToFront', {}, left);
  await run(`
    const { recording } = app.callStage;
    Object.assign(recording.options,
      { quality: '720p30', people: 'grid', background: '#00ff80' });
    return void (window.recording = recording);`);
  return { browser, run, wait };
};

const CENTERS = `
  const { tiles = [] } = window.recording.compositor ?? {};
  return isReady && tiles.length === 2 && tiles.map((tile) => [
    Math.round(tile.x + tile.width / 2),
    Math.round(tile.y + tile.height / 2),
  ]);`;

const assertPeople = ({ state, shown }) => {
  assert.equal(state, 'done');
  for (const pixel of shown.flat()) {
    const away = Math.max(pixel[0], 255 - pixel[1], Math.abs(pixel[2] - 128));
    assert.ok(away > 30, `only the background: ${pixel}`);
  }
};

test(
  'leaving a call ends its recording with the last picture',
  { timeout: 240000 },
  async (t) => {
    const { browser, run, wait } = await callRecording(t);
    await run('return void window.recording.start();');
    const points = `
      const isReady = window.recording.recorder?.activeMs > 2000;${CENTERS}`;
    await wait(points);
    const centers = await run(points);
    const active = await run(`
      const { activeMs } = window.recording.recorder;
      const closing = app.closeCall();
      await window.recording.dispose();
      await closing;
      return activeMs;`);
    const last = await run(lastScript(centers));
    t.diagnostic(JSON.stringify({ active, ...last }));
    assertPeople(last);
    assert.ok(last.ends.audio + PACKET_MS >= active - HOLE_MS);
    assert.ok(last.ends.audio + PACKET_MS >= last.ends.video);
    assert.deepEqual(browser.errors, []);
  },
);

const lateClock = `
  const { context } = window.recording.mixer;
  const { get } = Object.getOwnPropertyDescriptor(
    BaseAudioContext.prototype, 'currentTime');
  let seen = get.call(context);
  let at = performance.now();
  const refresh = () => {
    const now = performance.now();
    const isBusy = now - at > 100;
    at = now;
    if (!isBusy) seen = get.call(context);
    setTimeout(refresh, 5);
  };
  refresh();
  Object.defineProperty(context, 'currentTime', { get: () => seen });`;

test(
  'a busy page is not lost sound and a stopped mixer is',
  { timeout: 240000 },
  async (t) => {
    const { browser, run, wait } = await callRecording(t);
    await run('return void window.recording.start();');
    await wait(`
      const { t } = await import('/locale.js');
      const { recorder, notice } = window.recording;
      const isLost = notice === t('recording.sound.lost');
      return recorder?.activeMs > 5000 && !isLost;`);
    const notices = await run(`${lateClock}
      const { t } = await import('/locale.js');
      const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const lost = t('recording.sound.lost');
      const watch = async (ms) => {
        const until = performance.now() + ms;
        let isTold = false;
        while (performance.now() < until) {
          isTold ||= window.recording.notice === lost;
          await pause(20);
        }
        return isTold;
      };
      const busy = [];
      for (let i = 0; i < 6; i++) {
        await pause(70 * i);
        const until = performance.now() + 1000;
        while (performance.now() < until);
        busy.push(await watch(1200));
      }
      await context.suspend();
      await pause(1000);
      await context.resume();
      const stopped = await watch(1500);
      await window.recording.stop();
      return { busy, stopped };`);
    const busy = Array(6).fill(false);
    assert.deepEqual(notices, { busy, stopped: true });
    assert.deepEqual(browser.errors, []);
  },
);

test(
  'leaving a call while its recorder opens keeps the picture',
  { timeout: 240000 },
  async (t) => {
    const { browser, run, wait } = await callRecording(t);
    await run(`
      const { RecordingWriter } = await import('/recorder.js');
      const { open } = RecordingWriter.prototype;
      const gate = Promise.withResolvers();
      window.openWriter = gate.resolve;
      RecordingWriter.prototype.open = async function(...args) {
        window.isOpening = true;
        await gate.promise;
        return open.apply(this, args);
      };
      return void window.recording.start();`);
    const points = `
      const { frames = 0 } = window.recording.compositor ?? {};
      const isReady = window.isOpening && frames > 30;${CENTERS}`;
    await wait(points);
    const centers = await run(points);
    const state = await run(`
      const { state } = window.recording.recorder;
      const closing = app.closeCall();
      const disposed = window.recording.dispose();
      await closing;
      await new Promise((resolve) => setTimeout(resolve, 500));
      window.openWriter();
      await disposed;
      return state;`);
    assert.equal(state, 'idle');
    const last = await run(lastScript(centers));
    t.diagnostic(JSON.stringify(last));
    assertPeople(last);
    assert.deepEqual(browser.errors, []);
  },
);

test(
  'scenario 15: opt-out shows opted out and silences that voice',
  { timeout: 240000 },
  async (t) => {
    await startCallServer(t);
    const browser = await launch(t, CALL_FLAGS);
    const call = await startCall(t, browser);
    const left = call.left;
    const right = call.right;
    const run = (session, body) => harness.run(browser, session, body);
    await browser.request('Page.bringToFront', {}, left);
    await run(
      left,
      `document.querySelector('.call-controls [data-action=more]').click();
      document.querySelector('.call-bar-menu [data-action=record-panel]')
        .click();
      const people = document.querySelector('[data-record=people]');
      people.value = 'grid';
      people.dispatchEvent(new Event('change', { bubbles: true }));
      document.querySelector('.call-controls [data-action=record]')
        .click();
      return true;`,
    );
    await harness.wait(
      browser,
      left,
      `return app.callStage.recording.recorder?.state === 'recording';`,
    );
    const bob = await run(
      left,
      `const person = app.callStage.people.find((item) => item.nick === 'bob');
      return person ? person.endpoint : '';`,
    );
    assert.ok(bob);
    const mic = JSON.stringify(`${bob}/mic`);
    const heard = `const mixer = app.callStage.recording.mixer;
      return (mixer.gains.get(${mic}) ?? 0) > 0;`;
    await waitFor(browser, left, heard);

    const offered = `const button = document.querySelector('.call-opt-out');
      return !button.classList.contains('hidden') &&
        button.getAttribute('aria-pressed') === 'false';`;
    await waitFor(browser, right, offered);
    const ownHidden = `return document.querySelector('.call-opt-out')
      .classList.contains('hidden');`;
    assert.equal(await run(left, ownHidden), true);

    await run(
      right,
      `document.querySelector('.call-opt-out').click(); return true;`,
    );
    const opted = `const recording = app.callStage.recording;
      const tiles = recording.compositor.tiles;
      const tile = tiles.find((item) => item.placeholder === 'opted out');
      const gain = recording.mixer.gains.get(${mic}) ?? 0;
      return Boolean(tile) && gain === 0;`;
    await waitFor(browser, left, opted);
    const marked = `return Array.from(
      document.querySelectorAll('.call-roster .roster-opted'),
    ).length === 1;`;
    await waitFor(browser, left, marked);
    const pressed = `const notice = document.querySelector('.call-opt-out');
      const people = document.querySelector('.people-opt-out');
      return notice.getAttribute('aria-pressed') === 'true' &&
        people.getAttribute('aria-pressed') === 'true' &&
        notice.textContent === 'opted out · undo';`;
    await waitFor(browser, right, pressed);

    await run(
      right,
      `document.querySelector('.call-opt-out').click(); return true;`,
    );
    const back = `const recording = app.callStage.recording;
      const tiles = recording.compositor.tiles;
      const tile = tiles.find((item) => item.placeholder === 'opted out');
      return !tile && (recording.mixer.gains.get(${mic}) ?? 0) > 0;`;
    await waitFor(browser, left, back);

    await stopRecording(browser, left);
    await harness.wait(
      browser,
      left,
      `return app.callStage.recording.isActive === false;`,
      20000,
    );
  },
);
