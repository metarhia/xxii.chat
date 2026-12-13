'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const harness = require('./harness.js');

const { ORIGIN, MEDIA_FLAGS, launch, startCallServer, script } = harness;
const PANEL = '[data-panel="capture"].panel-body';
const RECORD = `${PANEL} [data-action="record"]`;
const PAUSE = `${PANEL} [data-action="record-pause"]`;
const SHARE = `${PANEL} [data-action="share"]`;
const CAMERA = `${PANEL} [data-action="camera"]`;

const settingOf = (name, value) =>
  `app.preferences.set('${name}', '${value}');`;

const currentId = `return app.capture.recorder.meta.id;`;
const closed = `
  return !app.capture && !document.querySelector('${PANEL} canvas');
`;

const storedMeta = (id) => `
  const { recordingApi } = await import('/recording-client.js');
  return recordingApi().meta({ recording: ${JSON.stringify(id)} });
`;

const picture = (slots) => `
  const canvas = document.querySelector('${PANEL} canvas');
  const tiles = app.capture.compositor.tiles;
  const slots = tiles.map(({ id }) => id.split('/').at(-1));
  return canvas?.width === 1280 && tiles.every(({ label }) => !label) &&
    slots.join() === ${JSON.stringify(slots.join())};
`;

test('solo capture', { timeout: 180000 }, async (t) => {
  await startCallServer(t);
  const browser = await launch(t, MEDIA_FLAGS);
  const { targetId } = await browser.request('Target.createTarget', {
    url: `${ORIGIN}/`,
  });
  const { sessionId } = await browser.request('Target.attachToTarget', {
    targetId,
    flatten: true,
  });
  await browser.request('Page.bringToFront', {}, sessionId);
  const run = (body) => harness.run(browser, sessionId, body);
  const wait = (body, ms) => harness.wait(browser, sessionId, body, ms);
  const click = async (selector) => {
    const result = await browser.request(
      'Runtime.evaluate',
      {
        expression: script(
          `document.querySelector(${JSON.stringify(selector)}).click();`,
        ),
        userGesture: true,
        returnByValue: true,
        awaitPromise: true,
      },
      sessionId,
    );
    assert.equal(result.exceptionDetails, undefined);
  };
  const recording = `return app.capture?.recorder?.state === 'recording';`;
  const elapsed = (ms) => `return app.capture?.recorder?.activeMs >= ${ms};`;
  await wait(`return app.connected && navigator.serviceWorker.controller &&
    app.mesh.peers.has(app.deviceId);`);
  await run(`const input = document.querySelector('#username-input');
      input.value = 'alex';
      input.dispatchEvent(new Event('change', { bubbles: true }));
    app.selectChat('general'); return true;`);

  await t.test(
    'session capture previews three layouts and saves locally',
    async () => {
      await run(`${settingOf('recordingQuality', '720p30')}
        app.openCapture(''); return true;`);
      assert.equal(
        await run(`const screen =
        document.querySelector('${PANEL} xxii-call-view');
      return app.capture.media.cameraOn === true &&
      app.capture.media.micOn === true &&
      app.capture.options.screenAudio === false &&
      screen.dataset.mode === 'capture' &&
      document.querySelector('${SHARE}')
        .getAttribute('aria-pressed') === 'false';`),
        true,
      );
      await wait(picture(['camera']));
      await click(SHARE);
      await wait(`return app.capture.media.micTrack?.readyState === 'live' &&
      app.capture.media.screenTrack?.readyState === 'live' &&
      app.capture.media.cameraTrack?.readyState === 'live';`);
      await wait(picture(['screen', 'camera']));
      assert.equal(
        await run(`
      const tiles = app.capture.compositor.tiles;
      const screen = tiles[0];
      const camera = tiles[1];
      return camera.x > screen.x && camera.y > screen.y &&
        camera.x + camera.width < screen.x + screen.width &&
        camera.y + camera.height < screen.y + screen.height;
    `),
        true,
      );
      await click(CAMERA);
      await wait(picture(['screen']));
      await click(CAMERA);
      await wait(picture(['screen', 'camera']));
      assert.equal(
        await run(`return app.capture.media.cameraOn === true &&
      app.capture.media.micOn === true &&
      app.preferences.settings.recordingScreen === true &&
      app.preferences.settings.recordingCamera === true &&
      app.preferences.settings.recordingMic === true;`),
        true,
      );
      await run(`app.preferences.set('recordingScreen', false);
        app.preferences.set('recordingScreenAudio', false); return true;`);
      await click(RECORD);
      await wait(recording);
      const id = await run(currentId);
      await click(`${PANEL} [data-action="camera-menu"]`);
      await run(`const choices = document.querySelectorAll(
          '.call-bar-menu [data-action=camera-picture]');
        for (const name of ['Beside', 'XL', '9:16', 'Top', 'Left']) {
          [...choices].find((item) => item.textContent === name).click();
        }
        app.capture.controls.menu.close();`);
      await wait(`const [screen, camera] = app.capture.compositor.tiles;
        const beside = camera.x + camera.width <= screen.x ||
          camera.y + camera.height <= screen.y;
        return Math.abs(camera.width - camera.height * 9 / 16) <= 1 &&
          beside && camera.x === 0 && camera.y === 0 &&
          app.capture.recorder.meta.id === ${JSON.stringify(id)};`);
      await wait(elapsed(1000));
      await wait(`const meta = document.getElementById('panel-meta');
        return !meta.hidden && /^\\d\\d:\\d\\d · [\\d.]+ \\w+$/.test(
          meta.textContent);`);
      await click(PAUSE);
      await wait(`return app.capture.recorder.state === 'paused';`);
      await click(PAUSE);
      await wait(recording);
      await wait(elapsed(3000));
      await click(RECORD);
      await wait(`return app.capture.isActive === false;`);
      assert.equal(
        await run(`return document.getElementById('panel-meta').hidden;`),
        true,
      );
      const meta = await run(storedMeta(id));
      assert.equal(meta.state, 'done');
      assert.equal(meta.call, '');
      assert.equal(meta.chat, '');
      assert.equal(meta.chatName, 'capture');
      assert.ok(meta.duration >= 3000);
      assert.ok(meta.size > 0);
      assert.equal(Object.hasOwn(meta, 'folder'), false);
      assert.equal(Object.hasOwn(meta, 'segments'), false);
      const records = `return Array.from(app.replica.keys('recording'));`;
      assert.deepEqual(await run(records), []);
      assert.equal(
        await run(`
      const { cameraTrack, micTrack, screenTrack } = app.capture.media;
      window.captureTracks = [cameraTrack, micTrack, screenTrack];
      return captureTracks.every((track) => track.readyState === 'live');
    `),
        true,
      );
      await click('#recordings-btn');
      await wait(
        `return !!document.querySelector('.recording-item[data-id="${id}"]');`,
      );
      await click('#panel-close-btn');
      assert.equal(
        await run(`return captureTracks.every(
      (track) => track.readyState === 'ended');`),
        true,
      );
      await click('#recordings-close');
    },
  );

  await t.test(
    'direct capture publishes a final card and confirms closing',
    async () => {
      const contact = await harness.openPerson(t, browser);
      const peer = await harness.run(browser, contact, 'return app.userId;');
      await harness.establishDirect(browser, sessionId, contact);
      await browser.request('Page.bringToFront', {}, sessionId);
      await run(`
      await app.openDirect('${peer}');
      app.selectDirect('${peer}');
      window.captureConfirms = [];
      return true;
    `);
      await click('#direct-capture-btn');
      await wait(
        `return app.capture.media.cameraTrack?.readyState === 'live';`,
      );
      await click(RECORD);
      await wait(recording);
      const id = await run(currentId);
      const records = `
        const replica = app.replicaOf(app.chat);
        return Array.from(replica.keys('recording'));
      `;
      assert.deepEqual(await run(records), []);
      assert.equal(
        await run(`return !!document.querySelector('.recording-card');`),
        false,
      );
      await run(
        `window.directCamera = app.capture.media.cameraTrack; return true;`,
      );
      await click('#panel-close-btn');
      assert.equal(await run(recording), true);
      await run(`
        const title = document.querySelector('.confirm-title').textContent;
        window.captureConfirms.push(title);
        document.querySelector('.confirm-cancel').click();
        return true;
      `);
      await wait(elapsed(1500));
      await click('#panel-close-btn');
      await run(`
        const title = document.querySelector('.confirm-title').textContent;
        window.captureConfirms.push(title);
        document.querySelector('.confirm-action').click();
        return true;
      `);
      await wait(closed);
      await wait(`return directCamera.readyState === 'ended';`);
      const card = `.recording-card[data-id="${id}"]`;
      await wait(`return !!document.querySelector(
        '${card} [data-action="watch-recording"]');`);
      const saved = await run(`const replica = app.replicaOf(app.chat);
      return {
        chat: app.chat,
        meta: replica.get('${id}'),
        text: document.querySelector('${card}').textContent,
        confirms: captureConfirms,
        general: Array.from(app.replica.keys('recording')),
      };
    `);
      assert.equal(saved.meta.call, '');
      assert.equal(saved.meta.chat, saved.chat);
      assert.ok(saved.meta.stopped >= saved.meta.timestamp);
      assert.match(saved.text, /^● @alex captured \d+ min▶ watch$/);
      assert.equal(saved.confirms.length, 2);
      assert.match(saved.confirms[0], /Stop the recording/);
      assert.deepEqual(saved.general, []);
    },
  );

  await t.test('recording uses the call screen controls', async () => {
    await run(`${settingOf('recordingQuality', '1080p60')}
      app.openCapture(''); return true;`);
    const panel = await run(`
      const root = document.querySelector('${PANEL}');
      const title = document.getElementById('panel-title');
      const record = root.querySelector('[data-action="record"]');
      const pause = root.querySelector('[data-action="record-pause"]');
      const control = (name) =>
        !!root.querySelector('[data-action="' + name + '"]');
      return {
        title: title.textContent,
        caption: title.classList.contains('caption'),
        headerHidden: document.getElementById('panel-meta').hidden,
        mode: root.querySelector('xxii-call-view').dataset.mode,
        controls: ['mic', 'camera', 'share', 'record'].map(control),
        recordControl: record.classList.contains('call-control'),
        recordLabel: record.querySelector('.call-label').textContent,
        pauseHidden: pause.classList.contains('hidden'),
        qualityValue: app.capture.options.quality,
      };
    `);
    assert.deepEqual(panel, {
      title: 'Recording',
      caption: true,
      headerHidden: true,
      mode: 'capture',
      controls: [true, true, true, true],
      recordControl: true,
      recordLabel: 'record',
      pauseHidden: true,
      qualityValue: '1080p60',
    });
    await run(`${settingOf('recordingQuality', '1080p30')}
        app.closePanel(); return true;`);
    await wait(closed);
  });

  await t.test('record and pause are icon buttons', async () => {
    await run(`app.openCapture(''); return true;`);
    await wait(`return app.capture.media.micTrack?.readyState === 'live';`);
    await click(RECORD);
    await wait(recording);
    assert.deepEqual(
      await run(`
        const root = document.querySelector('${PANEL}');
        const record = root.querySelector('[data-action="record"]');
        const pause = root.querySelector('[data-action="record-pause"]');
        return [
          record.querySelector('.call-label').textContent,
          record.classList.contains('recording'),
          pause.classList.contains('hidden'),
          pause.querySelector('.call-label').textContent,
          pause.querySelector('svg').dataset.icon,
        ];
      `),
      ['stop', true, false, 'pause', 'pause'],
    );
    await click(PAUSE);
    await wait(`return app.capture.recorder.state === 'paused';`);
    assert.equal(
      await run(`
        const pause = document.querySelector('${PAUSE}');
        return pause.querySelector('.call-label').textContent + ' ' +
          pause.querySelector('svg').dataset.icon;
      `),
      'resume play',
    );
    await click(RECORD);
    await wait(`return app.capture.isActive === false;`);
    await click('#panel-close-btn');
    await wait(closed);
  });

  await t.test('capture is unavailable while in a call', async (check) => {
    check.after(async () => {
      await run(`await app.closeCall(); return true;`);
      await wait(
        `return !document.querySelector('#direct-capture-btn').disabled;`,
      );
    });
    await click('#call-btn');
    await wait(`return app.callStage.mode === 'prejoin';`);
    await click('#prejoin [data-action=join]');
    await wait(`return app.callStage.mode === 'call';`);
    assert.deepEqual(
      await run(`
      const { disabled, title } = document.querySelector('#direct-capture-btn');
      return [[disabled, title]];
    `),
      [[true, 'Use the record control in your call']],
    );
    await run(`app.openCapture(''); return true;`);
    assert.equal(await run(closed), true);
  });

  await t.test('closing releases a pending microphone', async () => {
    await run(`
      const devices = navigator.mediaDevices;
      const capture = devices.getUserMedia.bind(devices);
      window.releaseMic = Promise.withResolvers();
      devices.getUserMedia = async (options) => {
        const stream = await capture(options);
        if (!options.audio) return stream;
        window.pendingTrack = stream.getAudioTracks()[0];
        await releaseMic.promise;
        return stream;
      };
      window.restoreMic = () => { delete devices.getUserMedia; };
    `);
    await run(`app.openCapture(''); return true;`);
    await wait(`return window.pendingTrack?.readyState === 'live';`);
    await click('#panel-close-btn');
    await wait(closed);
    await run(`releaseMic.resolve(); restoreMic();`);
    await wait(`return pendingTrack.readyState === 'ended';`);
  });
});
