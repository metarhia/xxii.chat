'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const harness = require('./harness.js');

const { ORIGIN, MEDIA_FLAGS, launch, startCallServer } = harness;
const ROW = '.recordings-list .recording-item';
const MENU_STATE = `
  const items = document.querySelectorAll('.recording-menu .menu-item');
  return Object.fromEntries(Array.from(items, (item) => [
    item.textContent, item.getAttribute('aria-disabled') === 'true']));
`;
const READY = `return document.readyState === 'complete' &&
  navigator.serviceWorker.controller && app.userId && window.repairRequest;`;

const TRACK_REPAIR = `
  globalThis.__xxiiTestNick = 'alex';
  const packetOf = (value) => {
    if (typeof value !== 'string') return null;
    try { return JSON.parse(value); } catch { return null; }
  };
  const post = MessagePort.prototype.postMessage;
  MessagePort.prototype.postMessage = function (message, ...options) {
    const send = () => post.call(this, message, ...options);
    const request = packetOf(message);
    if (request?.method !== 'recordingstore/repair') return send();
    const receive = ({ data }) => {
      const reply = packetOf(data);
      if (reply?.type !== 'callback' || reply.id !== request.id) return;
      this.removeEventListener('message', receive);
      window.repairReply = reply;
    };
    this.addEventListener('message', receive);
    window.repairRequest = true;
    if (!sessionStorage.getItem('delay-repair')) return send();
    window.sendRepair = async (renew = false) => {
      if (!renew) return send();
      sessionStorage.removeItem('delay-repair');
      const { app } = await import('/domain.js');
      if (!app.metacom.active) await app.metacom.toPromise('open');
      await app.recordings.repair();
      await app.refreshRecordings();
    };
  };
`;

const openTab = async (browser) => {
  const target = { url: 'about:blank' };
  const { targetId } = await browser.request('Target.createTarget', target);
  const attached = await browser.request('Target.attachToTarget', {
    targetId,
    flatten: true,
  });
  const session = attached.sessionId;
  await browser.request('Runtime.enable', {}, session);
  await browser.request('Page.enable', {}, session);
  await browser.request(
    'Page.addScriptToEvaluateOnNewDocument',
    {
      source: TRACK_REPAIR,
    },
    session,
  );
  await browser.request('Page.navigate', { url: `${ORIGIN}/` }, session);
  const run = (body) => harness.run(browser, session, body);
  const wait = (body, timeout) => harness.wait(browser, session, body, timeout);
  const click = (path) => run(`document.querySelector('${path}').click();`);
  const reply = async () => {
    await wait('return Boolean(window.repairReply);');
    const data = await run('return window.repairReply;');
    assert.equal(data.error, undefined, data.error?.message);
    return data.result;
  };
  await wait(READY, 45000);
  return { session, run, wait, click, reply };
};

const observeWorker = async (browser) => {
  const { targetInfos } = await browser.request('Target.getTargets');
  const worker = targetInfos.find(
    ({ type, url }) =>
      type === 'service_worker' && url === `${ORIGIN}/worker.js`,
  );
  if (!worker) return;
  const attached = await browser.request('Target.attachToTarget', {
    targetId: worker.targetId,
    flatten: true,
  });
  await browser.request('Runtime.enable', {}, attached.sessionId);
};

const startRecording = (extension, id) => `
  const { Recorder, RecordingWriter, FORMATS } = await import('/recorder.js');
  const { QUALITIES } = await import('/layout.js');
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 360;
  const context = canvas.getContext('2d');
  let frame = 0;
  setInterval(() => {
    context.fillStyle = 'hsl(' + (frame++ * 9 % 360) + ' 80% 50%)';
    context.fillRect(0, 0, canvas.width, canvas.height);
  }, 30);
  const audio = new AudioContext();
  const oscillator = audio.createOscillator();
  const destination = audio.createMediaStreamDestination();
  oscillator.connect(destination);
  oscillator.start();
  const video = canvas.captureStream(30).getVideoTracks()[0];
  const sound = destination.stream.getAudioTracks()[0];
  const compositor = { canvas, track: video };
  const mixer = { track: sound };
  const writer = new RecordingWriter();
  const extension = '${extension}';
  const formats = FORMATS.filter((format) => format.extension === extension);
  const quality = QUALITIES['720p30'];
  const options = { compositor, mixer, writer, quality, formats };
  const recorder = new Recorder(options);
  const fixture = { recorder, pending: null, saved: null, abandon: false,
    chunks: [] };
  const write = writer.write.bind(writer);
  writer.write = (recording, chunk, duration) => {
    if (fixture.abandon) return Promise.resolve(fixture.saved.size);
    const pending = write(recording, chunk, duration).then((size) => {
      fixture.chunks.push(chunk);
      fixture.saved = { size, duration };
      return size;
    });
    fixture.pending = pending;
    return pending;
  };
  const pause = writer.pause.bind(writer);
  writer.pause = (recording) => {
    fixture.paused = pause(recording);
    return fixture.paused;
  };
  window.fixture = fixture;
  return recorder.start({
    id: '${id}', title: 'Unfinished', chat: app.chat, chatName: app.chatName(),
    call: '', started: Date.now(), options: {}, people: [],
  });
`;

const unpublishedOf = (id, extension) => `
  const api = app.api.recordingstore;
  const meta = await api.meta({ recording: '${id}' });
  const { items } = await api.list();
  const reply = await fetch('/recordings/${id}/program.${extension}', {
    method: 'HEAD',
  });
  const entry = items.find(({ id }) => id === '${id}');
  return { meta, state: entry?.state ?? null,
    status: reply.status };
`;

const storedOf = (id) => `
  const meta = await app.api.recordingstore.meta({ recording: '${id}' });
  const url = '/recordings/${id}/program.' + meta.extension;
  const head = await fetch(url, { method: 'HEAD' });
  const size = Number(head.headers.get('Content-Length'));
  let headerDuration = null;
  if (meta.extension === 'webm') {
    const { durationSlotOf } = await import('/recording-webm.js');
    const end = Math.min(4095, size - 1);
    const reply = await fetch(url, { headers: { Range: 'bytes=0-' + end } });
    if (reply.status !== 206) throw new Error('Incorrect WebM header range');
    const header = await reply.arrayBuffer();
    const bytes = new Uint8Array(header);
    const slot = durationSlotOf(bytes);
    if (slot?.bytes === bytes) {
      const ticks = new DataView(header).getFloat64(slot.offset);
      headerDuration = ticks * slot.scale / 1000000;
    }
  }
  return { meta, size, headerDuration, status: head.status };
`;

const unpublished = (state) => ({ meta: null, state, status: 404 });

const reloadForRepair = async (browser, tab) => {
  await browser.request('Page.bringToFront', {}, tab.session);
  const previous = await tab.run(`
    sessionStorage.setItem('delay-repair', 'yes');
    return performance.timeOrigin;
  `);
  await browser.request('Page.reload', {}, tab.session);
  await tab.wait(
    `return performance.timeOrigin !== ${previous} &&
    app.connected && typeof window.sendRepair === 'function';`,
    45000,
  );
};

const assertLiveAcrossTab = async (browser, id, left) => {
  const right = await openTab(browser);
  const view = unpublishedOf(id, 'mp4');
  assert.equal((await right.reply()).repaired, 0);
  const failure = await left.run(`
    return window.fixture.recorder.error?.message ?? null;
  `);
  assert.equal(failure, null, browser.logs.join('\n'));
  assert.deepEqual(await right.run(view), unpublished('recording'));
  const attempt = await right.run(`
    try {
      await app.api.recordingstore.pause({ recording: '${id}' });
    } catch (error) {
      return error.message;
    }
    return '';
  `);
  assert.match(attempt, /not open in this tab/);
  await browser.request('Page.bringToFront', {}, left.session);
  await left.wait(`return window.fixture.recorder.activeMs >= 6500 &&
    window.fixture.saved?.size > 0;`);
  const paused = await left.run(`
    window.fixture.recorder.pause();
    return (await window.fixture.paused).meta.state;
  `);
  assert.equal(paused, 'paused');
  await reloadForRepair(browser, right);
  await right.run('window.sendRepair();');
  assert.deepEqual(await right.reply(), { repaired: 0, failed: 0 });
  assert.deepEqual(await right.run(view), unpublished('paused'));
  await right.click('#recordings-btn');
  await right.wait(`
    const row = document.querySelector('${ROW}[data-id=${id}]');
    return row?.querySelector('.recording-state').textContent === 'paused' &&
      row.querySelector('.recording-play').disabled &&
      row.querySelector('.recording-delete').disabled &&
      row.querySelector('.recording-download').hidden;
  `);
  await right.click(`${ROW}[data-id=${id}] .recording-more`);
  assert.deepEqual(await right.run(MENU_STATE), {
    Play: true,
    Rename: true,
    Delete: true,
  });
  return right;
};

const waitForPlayback = async (tab, id, extension, duration) => {
  await tab.click('.recording-play');
  await tab.wait(`
    const video = document.querySelector('.recordings-player');
    return video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
      video.videoWidth === 640 && Number.isFinite(video.duration) &&
      video.currentTime > 0;
  `);
  const played = await tab.run(`
    const video = document.querySelector('.recordings-player');
    return { path: new URL(video.src).pathname, duration: video.duration };
  `);
  assert.equal(played.path, `/recordings/${id}/program.${extension}`);
  assert.ok(played.duration >= duration / 1000 - 0.1, `${played.duration} s`);
};

for (const extension of ['webm', 'mp4']) {
  test(
    `scenario 17: startup repairs and plays interrupted ${extension}`,
    {
      timeout: 120000,
    },
    async (t) => {
      await startCallServer(t);
      const browser = await launch(t, MEDIA_FLAGS);
      const tab = await openTab(browser);
      await observeWorker(browser);
      assert.deepEqual(await tab.reply(), { repaired: 0, failed: 0 });
      await browser.request('Page.bringToFront', {}, tab.session);
      await harness.openChat(browser, tab.session, await harness.general());
      const id = `interrupted-${extension}`;
      const meta = await tab.run(startRecording(extension, id));
      assert.equal(meta.state, 'recording');
      assert.deepEqual(
        await tab.run(unpublishedOf(id, extension)),
        unpublished('recording'),
      );

      let other = null;
      if (extension === 'mp4') {
        other = await assertLiveAcrossTab(browser, id, tab);
      }
      await tab.wait(`return window.fixture.recorder.activeMs >= 6500 &&
        window.fixture.saved?.size > 0;`);
      const before = await tab.run(`
        window.fixture.abandon = true;
        await window.fixture.pending;
        const { saved, recorder, chunks } = window.fixture;
        const { sha256Hex } = await import('/hash.js');
        const checksum = await sha256Hex(await new Blob(chunks).arrayBuffer());
        return { ...saved, checksum, state: recorder.state };
      `);
      assert.equal(before.state, other ? 'paused' : 'recording');
      assert.ok(before.size > 0);
      assert.ok(before.duration > 500);

      await reloadForRepair(browser, tab);
      await browser.request('Page.bringToFront', {}, tab.session);
      await tab.click('#recordings-btn');
      assert.deepEqual(
        await tab.run(unpublishedOf(id, extension)),
        unpublished(before.state),
      );
      await tab.wait(`return document.querySelector('${ROW}[data-id=${id}]')
        ?.querySelector('.recording-play').disabled === true;`);
      if (other) {
        await reloadForRepair(browser, other);
        await Promise.all([
          tab.run('return window.sendRepair(true);'),
          other.run('window.sendRepair();'),
        ]);
        const replies = await Promise.all([tab.reply(), other.reply()]);
        const logs = browser.logs.join('\n');
        assert.equal(replies[0].repaired + replies[1].repaired, 1, logs);
        assert.equal(replies[0].failed + replies[1].failed, 0, logs);
      } else {
        await tab.run('window.sendRepair();');
        const reply = await tab.reply();
        assert.deepEqual(
          reply,
          { repaired: 1, failed: 0 },
          browser.logs.join('\n'),
        );
      }

      await tab.wait(`return document.querySelector('${ROW} .recording-state')
      ?.textContent === 'interrupted';`);
      const after = await tab.run(storedOf(id));
      assert.equal(after.status, 200);
      assert.equal(after.meta.state, 'interrupted');
      assert.equal(after.meta.size, before.size);
      assert.equal(after.size, before.size);
      const duration = after.meta.duration;
      assert.equal(duration, before.duration);
      if (extension === 'webm') {
        assert.ok(Math.abs(after.headerDuration - duration) < 0.000001);
      } else {
        const checksum = await tab.run(`
          const { sha256Hex } = await import('/hash.js');
          const response = await fetch('/recordings/${id}/program.mp4');
          return sha256Hex(await response.arrayBuffer());
        `);
        assert.equal(checksum, before.checksum);
      }
      const details = await tab.run(`
      const row = document.querySelector('${ROW}');
      const badge = row.querySelector('.recording-state');
      const enabled = (selector) => !row.querySelector(selector).disabled;
      const actions = ['.recording-play', '.recording-delete'].every(enabled);
      return { badge: badge.textContent, note: badge.title, actions,
        download: !row.querySelector('.recording-download').hidden };
    `);
      assert.deepEqual(details, {
        badge: 'interrupted',
        note: 'Recording ended unexpectedly',
        actions: true,
        download: true,
      });
      await browser.request('Page.bringToFront', {}, tab.session);
      await waitForPlayback(
        tab,
        id,
        extension,
        extension === 'webm' ? duration : 0,
      );
      assert.deepEqual(browser.errors, []);
    },
  );
}
