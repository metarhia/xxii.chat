'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const harness = require('./harness.js');

const { launch, startServer, stopServer, untilLoaded } = harness;

const openPage = async (browser) => {
  const url = 'about:blank';
  const created = await browser.request('Target.createTarget', { url });
  const targetId = created.targetId;
  const attach = { targetId, flatten: true };
  const target = await browser.request('Target.attachToTarget', attach);
  const sessionId = target.sessionId;
  await browser.request('Runtime.enable', {}, sessionId);
  await browser.request('Page.enable', {}, sessionId);
  await harness.loadAs(browser, sessionId, 'alex');
  await untilLoaded(browser, sessionId);
  return sessionId;
};

test(
  'component shell, relocation, and disposal',
  { timeout: 120000 },
  async (t) => {
    const dataPath = await fs.mkdtemp(
      path.join(os.tmpdir(), 'xxii-components-'),
    );
    t.after(() => fs.rm(dataPath, { recursive: true, force: true }));
    const server = await startServer(dataPath);
    t.after(() => stopServer(server));
    const browser = await launch(t);
    const run = (session, body) => harness.run(browser, session, body);
    const session = await openPage(browser);
    await harness.wait(browser, session, harness.READY);

    const shell = await run(
      session,
      `const appShell = document.querySelector('xxii-app');
    const names = ['sidebar', 'chat', 'settings', 'recordings', 'panel'];
    const present = names.every((name) => appShell[name]);
    return {
      tag: appShell.localName,
      present,
      overlays: document.querySelector('.app-overlays') !== null,
      backdrop: appShell.backdrop.id,
    };`,
    );
    assert.equal(shell.tag, 'xxii-app');
    assert.equal(shell.present, true);
    assert.equal(shell.overlays, true);
    assert.equal(shell.backdrop, 'backdrop');

    const relocated = await run(
      session,
      `const input = document.querySelector('#message-input');
    input.value = 'keep this draft';
    const side = document.createElement('div');
    app.chatView.before(side);
    app.app.dockChat(side);
    const parked = app.chatView.parentElement === side;
    const draft = input.value;
    app.app.releaseChat(side);
    side.remove();
    return {
      parked,
      draft,
      restored: app.chatView.parentElement === app.app,
    };`,
    );
    assert.equal(relocated.parked, true);
    assert.equal(relocated.draft, 'keep this draft');
    assert.equal(relocated.restored, true);

    const header = await run(
      session,
      `let clicks = 0;
    const node = document.querySelector('xxii-chat-header');
    const count = () => {
      clicks += 1;
    };
    node.addEventListener('xxii-chat-header-action', count);
    const parent = node.parentElement;
    const park = document.createElement('div');
    document.body.append(park);
    park.append(node);
    parent.prepend(node);
    node.querySelector('#menu-btn').click();
    node.removeEventListener('xxii-chat-header-action', count);
    park.remove();
    return clicks;`,
    );
    assert.equal(header, 1);

    const tile = await run(
      session,
      `const canvas = document.createElement('canvas');
    canvas.width = 2;
    canvas.height = 2;
    const stream = canvas.captureStream(0);
    const track = stream.getVideoTracks()[0];
    const node = document.createElement('xxii-call-tile');
    node.initialize('ep', true, 'camera');
    node.paintCamera({
      track,
      name: 'Ada',
      color: '#333',
      line: 'Ada',
      local: true,
      poor: false,
      order: 0,
    });
    document.body.append(node);
    const video = node.querySelector('video');
    const park = document.createElement('div');
    document.body.append(park);
    park.append(node);
    const kept = node.isConnected && node.querySelector('video') === video &&
      video.srcObject?.getVideoTracks?.()[0] === track;
    node.remove();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const released = video.srcObject === null;
    track.stop();
    park.remove();
    return { kept, released };`,
    );
    assert.equal(tile.kept, true);
    assert.equal(tile.released, true);

    const ring = await run(
      session,
      `app.ring.show({
      call: 'component-call',
      chat: app.chat,
      nick: 'Ada',
      tab: 'tab',
      peer: 'peer',
    });
    app.ring.show({
      call: 'component-call',
      chat: app.chat,
      nick: 'Ada',
      tab: 'tab',
      peer: 'peer',
    });
    const shown = document.querySelectorAll('#incoming-call').length;
    app.ring.stop();
    await new Promise((resolve) => setTimeout(resolve, 40));
    return { shown, gone: document.getElementById('incoming-call') === null };`,
    );
    assert.equal(ring.shown, 1);
    assert.equal(ring.gone, true);

    const surfaces = await run(
      session,
      `const { CallControls } = await import('/call-controls.js');
    const stage = app.ensureCallStage();
    stage.controls = new CallControls(stage);
    stage.mount('prejoin');
    const prejoin = document.getElementById('prejoin').localName;
    stage.mount('lobby');
    const lobby = document.getElementById('lobby').localName;
    stage.mount('call');
    const call = document.getElementById('call-view').localName;
    const docked = app.chatView.closest('.call-side') !== null;
    stage.collapse();
    const mini = document.getElementById('mini-call').localName;
    const undocked = app.chatView.closest('.call-side') === null;
    stage.expand();
    stage.detach();
    return {
      prejoin,
      lobby,
      call,
      docked,
      mini,
      undocked,
      clear: document.getElementById('call-view') === null,
    };`,
    );
    assert.equal(surfaces.prejoin, 'xxii-prejoin');
    assert.equal(surfaces.lobby, 'xxii-call-lobby');
    assert.equal(surfaces.call, 'xxii-call-view');
    assert.equal(surfaces.docked, true);
    assert.equal(surfaces.mini, 'xxii-mini-call');
    assert.equal(surfaces.undocked, true);
    assert.equal(surfaces.clear, true);

    const restoredShell = await run(
      session,
      `const shell = document.querySelector('xxii-app');
    const parent = shell.parentElement;
    const backdrop = shell.backdrop;
    const input = document.querySelector('#message-input');
    input.value = 'draft survives removal';
    const top = app.chatMessages.scrollTop;
    shell.remove();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const detached = document.querySelector('.app-overlays') === null;
    parent.append(shell);
    return {
      detached,
      same: shell.backdrop === backdrop,
      connected: shell.backdrop.isConnected,
      draft: input.value,
      scroll: app.chatMessages.scrollTop === top,
      menu: shell.menu.localName,
      toast: shell.toast.localName,
    };`,
    );
    assert.equal(restoredShell.detached, true);
    assert.equal(restoredShell.same, true);
    assert.equal(restoredShell.connected, true);
    assert.equal(restoredShell.draft, 'draft survives removal');
    assert.equal(restoredShell.scroll, true);
    assert.equal(restoredShell.menu, 'xxii-menu');
    assert.equal(restoredShell.toast, 'xxii-toast');

    const moved = await run(
      session,
      `const shell = app.app;
    const parent = shell.parentElement;
    const park = document.createElement('div');
    parent.append(park);
    park.append(shell);
    const followed = shell.nextElementSibling === shell.backdrop.parentElement;
    parent.append(shell);
    park.remove();
    const box = app.chatMessages;
    const top = box.scrollTop;
    const side = document.createElement('div');
    app.chatView.before(side);
    app.app.dockChat(side);
    const parked = app.chatMessages.scrollTop === top;
    app.app.releaseChat(side);
    const restored = app.chatMessages.scrollTop === top;
    side.remove();
    const home = shell.parentElement === parent;
    return { followed, parked, restored, home };`,
    );
    assert.equal(moved.followed, true);
    assert.equal(moved.parked, true);
    assert.equal(moved.restored, true);
    assert.equal(moved.home, true);

    const tileAgain = await run(
      session,
      `const canvas = document.createElement('canvas');
    canvas.width = 2;
    canvas.height = 2;
    const stream = canvas.captureStream(0);
    const track = stream.getVideoTracks()[0];
    const node = document.createElement('xxii-call-tile');
    node.initialize('ep', true, 'camera');
    node.initialize('ep', true, 'camera');
    node.paintCamera({
      track,
      name: 'Ada',
      color: '#333',
      line: 'Ada',
      local: true,
      poor: false,
      order: 0,
    });
    document.body.append(node);
    node.remove();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const released = node.querySelector('video').srcObject === null;
    const live = track.readyState === 'live';
    document.body.append(node);
    const restored = node.querySelector('video').srcObject
      ?.getVideoTracks?.()[0] === track;
    const videos = node.querySelectorAll('video').length;
    node.remove();
    track.stop();
    return { released, live, restored, videos };`,
    );
    assert.equal(tileAgain.released, true);
    assert.equal(tileAgain.live, true);
    assert.equal(tileAgain.restored, true);
    assert.equal(tileAgain.videos, 1);

    const notes = await run(
      session,
      `const { ChatMedia } = await import('/chat-media.js');
    const media = new ChatMedia();
    const blob = new Blob(['voice'], { type: 'audio/webm' });
    const file = {
      name: 'note.webm',
      mime: 'audio/webm',
      presentation: 'voice',
      checksum: 'voice-checksum',
      waveform: '89',
    };
    let loads = 0;
    const note = media.create(file, () => {
      loads += 1;
      return new Promise((resolve) => setTimeout(() => resolve(blob), 30));
    });
    note.configure(file, () => blob, {
      activate() {},
      close() {},
      showSpeedMenu() {},
    });
    document.body.append(note);
    const players = note.querySelectorAll('audio').length;
    note.querySelector('.note-play').click();
    note.remove();
    await new Promise((resolve) => setTimeout(resolve, 80));
    const src = note.querySelector('audio').getAttribute('src');
    const firstLoads = loads;
    document.body.append(note);
    note.querySelector('.note-speed').click();
    const menu = document.querySelector('.chat-media-menu');
    const opened = menu !== null && !menu.classList.contains('hidden');
    note.remove();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const menuClosed = menu.classList.contains('hidden');
    document.body.append(note);
    note.querySelector('.note-play').click();
    await new Promise((resolve) => setTimeout(resolve, 80));
    const again = Boolean(note.querySelector('audio').getAttribute('src'));
    const holder = document.createElement('div');
    document.body.append(holder);
    holder.append(note);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const moved = Boolean(note.querySelector('audio').getAttribute('src'));
    note.remove();
    holder.remove();
    const circle = media.create(
      { ...file, presentation: 'circle', mime: 'video/webm', name: 'c.webm' },
      () => new Promise(() => {}),
    );
    document.body.append(circle);
    circle.remove();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const circleCount = circle.querySelectorAll('video').length;
    const revived = media.create(
      {
        ...file,
        presentation: 'circle',
        mime: 'video/webm',
        name: 'd.webm',
        checksum: 'circle-reconnect',
      },
      () => blob,
    );
    revived.style.cssText =
      'position:fixed;left:8px;top:8px;width:120px;height:120px';
    document.body.append(revived);
    revived.remove();
    await new Promise((resolve) => setTimeout(resolve, 0));
    document.body.append(revived);
    await new Promise((resolve) => setTimeout(resolve, 150));
    const circleSrc = Boolean(
      revived.querySelector('video').getAttribute('src'),
    );
    revived.remove();
    return {
      players,
      loads: firstLoads,
      src,
      circle: circleCount,
      opened,
      menuClosed,
      again,
      moved,
      circleSrc,
    };`,
    );
    assert.equal(notes.players, 1);
    assert.equal(notes.loads, 1);
    assert.equal(notes.src, null);
    assert.equal(notes.circle, 1);
    assert.equal(notes.opened, true);
    assert.equal(notes.menuClosed, true);
    assert.equal(notes.again, true);
    assert.equal(notes.moved, true);
    assert.equal(notes.circleSrc, true);

    const capture = await run(
      session,
      `const panel = document.createElement('xxii-capture-panel');
    document.body.append(panel);
    const screen = document.createElement('div');
    const record = document.createElement('button');
    record.dataset.action = 'record';
    screen.append(record);
    panel.mount(screen);
    let clicks = 0;
    const handlers = {
      click() { clicks += 1; },
      change() {},
    };
    panel.bind(handlers);
    panel.bind(handlers);
    panel.querySelector('[data-action="record"]').click();
    const once = clicks;
    const parent = panel.parentElement;
    panel.remove();
    parent.append(panel);
    panel.querySelector('[data-action="record"]').click();
    const moved = clicks;
    panel.remove();
    await new Promise((resolve) => setTimeout(resolve, 0));
    parent.append(panel);
    panel.querySelector('[data-action="record"]').click();
    const dropped = clicks;
    panel.remove();
    return { once, moved, dropped };`,
    );
    assert.equal(capture.once, 1);
    assert.equal(capture.moved, 2);
    assert.equal(capture.dropped, 2);

    const previews = await run(
      session,
      `for (let i = 0; i < 60; i++) {
      const url = URL.createObjectURL(new Blob([String(i)]));
      app.previewCache.remember('preview-' + i, url);
    }
    const bounded = app.previewCache.urls.size <= 48;
    const load = app.loadFile.bind(app);
    let resolve;
    const pending = new Promise((done) => { resolve = done; });
    app.loadFile = () => pending;
    const file = {
      checksum: 'stale-preview',
      id: 'stale',
      mime: 'image/png',
      name: 'a.png',
      size: 1,
    };
    const task = app.previewOf(file);
    app.dropPreviews();
    resolve(new Blob(['png'], { type: 'image/png' }));
    await task;
    const stale = app.previewCache.urls.has('stale-preview');
    app.loadFile = load;
    return { bounded, stale };`,
    );
    assert.equal(previews.bounded, true);
    assert.equal(previews.stale, false);

    const late = await run(
      session,
      `const load = app.loadFile.bind(app);
    app.loadFile = async () => null;
    const file = {
      checksum: 'late-preview',
      id: 'late',
      mime: 'image/png',
      name: 'late.png',
      size: 1,
    };
    app.lightbox.open([file], 0);
    await app.previewOf(file);
    const url = URL.createObjectURL(new Blob(['late']));
    app.previewCache.remember('late-preview', url);
    const image = document.querySelector('.lightbox-image');
    const shown = image.getAttribute('src') === url;
    const other = URL.createObjectURL(new Blob(['other']));
    app.previewCache.remember('other-preview', other);
    const kept = image.getAttribute('src') === url;
    app.loadFile = load;
    app.lightbox.close();
    return { shown, kept };`,
    );
    assert.equal(late.shown, true);
    assert.equal(late.kept, true);

    const race = await run(
      session,
      `const load = app.loadFile.bind(app);
    const resolvers = [];
    app.loadFile = () => new Promise((done) => resolvers.push(done));
    const file = {
      checksum: 'race-preview',
      id: 'race',
      mime: 'image/png',
      name: 'a.png',
      size: 1,
    };
    const first = app.previewOf(file);
    app.dropPreviews();
    const second = app.previewOf(file);
    resolvers[0](new Blob(['old'], { type: 'image/png' }));
    await first;
    const third = app.previewOf(file);
    const joined = third === second;
    resolvers[1](new Blob(['new'], { type: 'image/png' }));
    const url = await second;
    const kept = app.previewCache.urls.get('race-preview') === url;
    app.loadFile = load;
    app.dropPreviews();
    return { joined, kept, loads: resolvers.length };`,
    );
    assert.equal(race.joined, true);
    assert.equal(race.kept, true);
    assert.equal(race.loads, 2);

    const reload = await run(
      session,
      `const load = app.loadFile.bind(app);
    let calls = 0;
    app.loadFile = async () => {
      calls += 1;
      return new Blob(['png'], { type: 'image/png' });
    };
    const file = {
      checksum: 'reload-preview',
      id: 'reload',
      mime: 'image/png',
      name: 'b.png',
      size: 1,
    };
    const first = await app.previewOf(file);
    const second = await app.previewOf(file);
    app.loadFile = load;
    app.dropPreviews();
    return { calls, same: first === second && first !== '' };`,
    );
    assert.equal(reload.calls, 1);
    assert.equal(reload.same, true);

    const again = await run(
      session,
      `const { CallControls } = await import('/call-controls.js');
    const { createPip } = await import('/pip-call.js');
    const stage = app.ensureCallStage();
    stage.controls = new CallControls(stage);
    stage.mount('prejoin');
    stage.mount('lobby');
    stage.mount('call');
    stage.collapse();
    stage.expand();
    stage.collapse();
    stage.expand();
    stage.mount('lobby');
    stage.detach();
    const first = createPip();
    const second = createPip();
    document.body.append(first, second);
    first.paint({
      endpoint: 'a',
      local: false,
      track: null,
      name: 'A',
      color: '#111',
      label: 'Ada',
      speaking: false,
      level: 0,
    });
    second.paint({
      endpoint: 'b',
      local: true,
      track: null,
      name: 'B',
      color: '#222',
      label: 'Bea',
      speaking: true,
      level: 0.4,
    });
    const labels = [
      first.querySelector('.pip-name').textContent,
      second.querySelector('.pip-name').textContent,
    ];
    first.remove();
    second.remove();
    return {
      views: document.querySelectorAll('xxii-call-view').length,
      minis: document.querySelectorAll('xxii-mini-call').length,
      lobbies: document.querySelectorAll('xxii-call-lobby').length,
      labels,
    };`,
    );
    assert.equal(again.views, 0);
    assert.equal(again.minis, 0);
    assert.equal(again.lobbies, 0);
    assert.deepEqual(again.labels, ['Ada', 'Bea']);
  },
);
