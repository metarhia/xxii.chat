'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const harness = require('./harness.js');
const { chatScript } = require('./fixtures/chat-tab.js');
const { fixture } = require('./recording-edit-fixture.js');

const q = JSON.stringify;
const modal = (title) => {
  const selector = `dialog[open][aria-label="${title}"]`;
  return `document.querySelector(${q(selector)})`;
};
const COLLECTIONS = '[data-view="collections"] #collections-view';
const collectionText = (text) => `
  const collection = document.querySelector(${q(COLLECTIONS)});
  return collection?.textContent.replace(/[\\u2068\\u2069]/g, '')
    .includes(${q(text)});
`;
const savedText = (text) => `
  const { items } = await app.api.personal.query({ entity: 'saved-messages' });
  return items.some(({ value }) => value?.on && value.text === ${q(text)});
`;
const choose = (label, root = 'dialog[open]') => `
  const buttons = document.querySelectorAll(${q(`${root} button`)});
  const label = ${q(label)};
  const action = [...buttons].find((node) => node.textContent.trim() === label);
  action.click();
`;
const statusIs = (text, root = 'dialog[open]') => `
  const status = document.querySelector(${q(`${root} [role=status]`)});
  return status?.textContent.replace(/[\\u2068\\u2069]/g, '')
    .includes(${q(text)});
`;
const readyVideo = (root) => `
  const note = document.querySelector(${q(root)});
  const video = note?.querySelector('video');
  return video?.readyState > 0 && !note.querySelector('input').disabled;
`;
const checkVideo = async (tab, root) => {
  await tab.wait(readyVideo(root));
  const controls = await tab.run(`
    const url = document.querySelector(${q(`${root} a[download]`)}).href;
    const blob = await (await fetch(url)).blob();
    const note = document.querySelector(${q(root)});
    const video = note.querySelector('video');
    const bar = note.querySelector('.video-attachment-controls');
    const play = bar.querySelector('.circle-toggle');
    const frame = note.querySelector('.circle-frame');
    play.focus();
    const { outlineStyle } = getComputedStyle(frame);
    const { borderRadius } = getComputedStyle(video);
    const playback = bar.querySelector('.video-playback');
    video.pause();
    play.blur();
    frame.dispatchEvent(new PointerEvent('pointerenter'));
    const [fade] = playback.getAnimations();
    const duration = fade.effect.getTiming().duration;
    fade.currentTime = duration / 2;
    const opacity = () => Number(getComputedStyle(playback).opacity);
    const partial = opacity() > 0 && opacity() < 1;
    fade.finish();
    const hidden = opacity() === 0;
    frame.dispatchEvent(new PointerEvent('pointermove'));
    const revealed = opacity() > 0.99;
    const more = bar.querySelector('.video-menu-toggle');
    more.click();
    const menu = document.getElementById(more.getAttribute('aria-controls'));
    const items = [...menu.querySelectorAll('[role=menuitem]')];
    const labels = items.map((item) => item.textContent);
    items.find((item) => item.textContent === 'Mute').click();
    const seek = bar.querySelector('input');
    seek.value = 20;
    seek.dispatchEvent(new Event('input'));
    const box = playback.getBoundingClientRect();
    const picture = video.getBoundingClientRect();
    const menuBox = more.getBoundingClientRect();
    return { native: video.controls, download: blob.size > 0,
      muted: video.muted, position: Math.round(100 * video.currentTime /
        video.duration), round: borderRadius === '50%', outlineStyle,
      overlay: play === playback.firstElementChild &&
        play.nextElementSibling === seek && seek.nextElementSibling.title ===
          'Stop video message' && seek.offsetWidth > box.width / 2 &&
        Math.abs(picture.bottom - box.bottom - 4) < 1 &&
        Math.abs(picture.width - box.width - 8) < 1 &&
        Math.abs(menuBox.top - picture.top - 4) < 1 &&
        Math.abs(picture.right - menuBox.right - 4) < 1,
      duration, partial, hidden, revealed, labels };
  `);
  assert.deepEqual(controls, {
    native: false,
    download: true,
    muted: true,
    position: 20,
    round: true,
    outlineStyle: 'none',
    overlay: true,
    duration: 3000,
    partial: true,
    hidden: true,
    revealed: true,
    labels: [
      'Play',
      'Stop',
      'Mute',
      'Download',
      'Save video to Recordings',
      'Transcript',
      'Enter full screen',
    ],
  });
  await tab.run(`
    const note = document.querySelector(${q(root)});
    const video = note.querySelector('video');
    const stop = note.querySelector('[aria-label="Stop video message"]');
    stop.click();
    await new Promise((resolve) => {
      video.addEventListener('playing', () => {
        stop.click();
        resolve();
      }, { once: true });
      video.click();
    });
    if (!video.paused || video.currentTime !== 0) {
      throw new Error('Stop did not reset playback');
    }
  `);
};
const retryLanguage = (root, language) => `
  const panel = document.querySelector(${q(`${root} .transcript-language`)});
  const select = panel.querySelector('select');
  select.value = ${q(language)};
  select.dispatchEvent(new Event('change', { bubbles: true }));
  panel.querySelector('button').click();
`;
const audioLanguage = (language) => `
  window.LanguageModel = {
    availability: async () => 'available',
    create: async () => ({
      prompt: async ([{ content }]) => {
        const audio = content.find(({ type }) => type === 'audio').value;
        const context = new OfflineAudioContext(1, 1, 16000);
        const bytes = await audio.arrayBuffer();
        const decoded = await context.decodeAudioData(bytes);
        window.languageSample = [audio.type, decoded.duration];
        return ${q(language)};
      },
      destroy() {},
    }),
  };
`;

const open = async (t, browser, nick, path = '') => {
  const { sessionId } = await harness.openAs(t, browser, nick);
  const isWatch = path.startsWith('/watch.html');
  if (isWatch) {
    const url = harness.ORIGIN + path;
    await browser.request('Page.navigate', { url }, sessionId);
    await harness.waitHref(browser, sessionId, '/watch.html');
  }
  const run = (code) => {
    if (!isWatch) return harness.run(browser, sessionId, code);
    return browser.evaluate(sessionId, `(async () => { ${code} })()`);
  };
  const wait = async (code, ms = 15000) => {
    if (!isWatch) {
      await harness.wait(browser, sessionId, code, ms);
      return;
    }
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      if (await run(code).catch(() => false)) return;
      await delay(100);
    }
    const state = await run(`
      return { href: location.href, title: document.title,
        status: document.querySelector('[role=status]')?.textContent,
        media: document.querySelector('video')?.error?.message };`);
    const detail = JSON.stringify(state);
    throw new Error(`Watch condition timed out: ${code}\n${detail}`);
  };
  return { sessionId, run, wait };
};

const identify = async (tab) => {
  await tab.wait(
    `
    if (!app.recordings || !app.connected || !app.userId || !app.deviceId) {
      return false;
    }
    const upstream = await app.api.identity.upstream();
    return upstream.state === 'authenticated' && upstream.userId === app.userId;
  `,
    35000,
  );
  return tab.run('return app.userId;');
};

test('captions and chapters follow cuts and speed changes', async () => {
  const { captionCues, remapTracks, vttOf } =
    await import('../application/static/video-metadata.js');
  const captions = [
    '1',
    '00:00:00,500 --> 00:00:03,000',
    '<b>One &amp; two</b>',
  ].join('\n');
  const chapters = [
    { at: 800, title: 'First' },
    { at: 1500, title: 'Cut' },
    { at: 2200, title: 'Second' },
  ];
  const kept = [
    { start: 600, end: 1000 },
    { start: 2000, end: 2800 },
  ];
  const result = remapTracks(
    { chapters, cues: captionCues(captions) },
    kept,
    2,
  );
  assert.deepEqual(result, {
    chapters: [
      { at: 100, title: 'First' },
      { at: 300, title: 'Second' },
    ],
    cues: [
      { start: 0, end: 200, text: 'One & two' },
      { start: 200, end: 600, text: 'One & two' },
    ],
  });
  assert.deepEqual(captionCues(vttOf(result.cues)), result.cues);
});

test('four posters at once, skipping removed rows and bad keys', async (t) => {
  await harness.startCallServer(t);
  const browser = await harness.launch(t);
  const tab = await open(t, browser, 'Ada');
  await tab.wait('return Boolean(app.api?.protectedfiles);');
  const refused = await tab.run(`
    return app.api.protectedfiles.details({}).catch((error) => error.message);
  `);
  assert.equal(refused, 'files/invalid');
  await tab.run(`
    const { renderWatchLibrary } = await import('/watch-library.js');
    const { createDetails, sealDetails } = await import('/file-details.js');
    const { newFileKey, fileKeyText } = await import('/file-manifest.js');
    const { linkUrlOf } = await import('/file-links.js');
    const { newToken } = await import('/ids.js');
    const { b64u } = await import('/canonical.js');
    const canvas = document.createElement('canvas');
    const jpeg = await new Promise((done) => canvas.toBlob(done, 'image/jpeg'));
    const poster = b64u(new Uint8Array(await jpeg.arrayBuffer()));
    const details = createDetails({ name: 'Clip', mime: 'video/mp4', poster });
    const fileKey = newFileKey();
    const { id, text } = await sealDetails({ fileKey, details });
    const token = newToken();
    const history = Array.from({ length: 6 }, (_, index) => {
      const blob = String(index).repeat(64);
      const key = index === 0 ? newToken() : fileKeyText(fileKey);
      const href = linkUrlOf({ blob, details: id, token, key });
      return { vid: blob, href, name: 'Clip ' + index };
    });
    let account = '';
    let refresh;
    const hub = {
      scope: () => account,
      read: () => account ? history : [],
      subscribe: (id, fn) => { refresh = fn; },
    };
    const host = document.createElement('div');
    document.body.append(host);
    const calls = [];
    const gate = Promise.withResolvers();
    const read = async (page) => {
      calls.push(page);
      await gate.promise;
      return text;
    };
    renderWatchLibrary(hub, host, 'continueWatching', { details: read });
    account = 'Ada';
    refresh();
    const rows = host.querySelectorAll('.collection-video');
    for (const row of rows) row.style.cssText = 'position:fixed;inset:0';
    window.library = { rows, calls, gate, host, history, read };
  `);
  await tab.wait('return library.calls.length >= 4;');
  const first = await tab.run(`
    const { rows, calls, gate } = library;
    rows[4].remove();
    gate.resolve();
    return calls.length;
  `);
  assert.equal(first, 4);
  await tab.wait('return library.host.querySelectorAll("img").length === 4;');
  const result = await tab.run(`
    const { rows, calls } = library;
    return {
      reads: calls.map(({ blob }) => blob[0]),
      key: calls.some((page) => 'key' in page),
      icon: Boolean(rows[0].querySelector('[data-icon=play]')),
      picture: Boolean(rows[0].querySelector('img')),
    };
  `);
  assert.deepEqual(result, {
    reads: ['0', '1', '2', '3', '5'],
    key: false,
    icon: true,
    picture: false,
  });

  const switched = await tab.run(`
    const { renderWatchLibrary } = await import('/watch-library.js');
    const { history, calls, host, read } = library;
    const other = { ...history[1], vid: history[2].vid };
    const items = [other, history[3]];
    let account = 'Ada';
    const hub = { scope: () => account, read: () => items, subscribe() {} };
    const decoded = Promise.withResolvers();
    const decode = HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode = async function () {
      await decode.call(this);
      account = 'Lin';
      decoded.resolve();
    };
    host.replaceChildren();
    calls.length = 0;
    renderWatchLibrary(hub, host, 'continueWatching', { details: read });
    const rows = host.querySelectorAll('.collection-video');
    for (const row of rows) row.style.cssText = 'position:fixed;inset:0';
    await decoded.promise;
    await new Promise(requestAnimationFrame);
    HTMLImageElement.prototype.decode = decode;
    return {
      reads: calls.map(({ blob }) => blob[0]),
      icons: host.querySelectorAll('[data-icon=play]').length,
      images: host.querySelectorAll('img').length,
    };
  `);
  assert.deepEqual(switched, { reads: ['3'], icons: 2, images: 0 });
});

test('a sealed recording plays by link until withdrawn', async (t) => {
  await harness.startCallServer(t);
  const browser = await harness.launch(t, harness.MEDIA_FLAGS);
  const owner = await open(t, browser, 'Ada');
  const digest = await owner.run(`
    const { RecordingWriter } = await import('/recorder.js');
    const { sha256Hex } = await import('/hash.js');
    const mime = 'video/mp4';
    const clip = await (${fixture})(mime);
    const writer = new RecordingWriter();
    try {
      await writer.open('lesson', {
        title: 'Lesson', started: Date.now(), mime, extension: 'mp4',
        imported: true, chat: app.chat, chatName: app.chatName(),
      });
      await writer.write('lesson', clip, 4200);
      await writer.close('lesson', 4200);
    } finally {
      writer.stop();
    }
    return sha256Hex(await clip.arrayBuffer());
  `);
  const share = `return app.api.protectedfiles.share({ recording: 'lesson' });`;
  assert.equal(await owner.run(share), null);
  const stored = (entity) => `
    const { items } = await app.api.personal.query({ entity: ${q(entity)} });
    return Boolean(items[0]?.value?.file?.blob);
  `;
  await owner.wait(stored('recordings'));
  const { hash, url } = await owner.run(share);
  assert.match(url, /^\/watch\.html#[a-f0-9]{64}\.[\w-]{43}\.[\w-]{43}\.$/);
  await owner.wait(stored('shared'));
  const link = `{ hash: ${q(hash)} }`;
  const show = `return app.api.protectedfiles.sharedLink(${link});`;
  assert.deepEqual(await owner.run(show), { hash, url, linked: true });
  const viewer = await open(t, browser, 'Lin', url);
  await viewer.wait(
    `return document.querySelector('#watch-player')?.readyState > 0;`,
  );
  const received = await viewer.run(`
    const { sha256Hex } = await import('/hash.js');
    const player = document.querySelector('#watch-player');
    const response = await fetch(player.currentSrc);
    return sha256Hex(await response.arrayBuffer());
  `);
  assert.equal(received, digest);
  await owner.run(`await app.api.protectedfiles.unshare(${link});`);
  assert.equal(await owner.run(show), null);
});

test('regular and circular chat videos can play in full screen', async (t) => {
  await harness.startCallServer(t);
  const browser = await harness.launch(t, harness.MEDIA_FLAGS);
  const tab = await open(t, browser, 'Ada');
  await tab.wait('return app.recordings && app.userId;');
  await tab.run(`
    const clip = await (${fixture})('video/mp4');
    const file = (name) => new File([clip], name, { type: 'video/mp4' });
    const circle = file('Circle.mp4');
    app.speech.notes.set(circle, { data: { presentation: 'circle' } });
    app.addFiles([file('Rectangle.mp4'), circle]);
  `);
  for (const tag of ['xxii-video-attachment', 'xxii-circle-note']) {
    const root = `.pending-video ${tag}`;
    const note = `document.querySelector(${q(root)})`;
    const toggle = `${note}.querySelector('.video-fullscreen')`;
    await tab.wait(readyVideo(root));
    const nameShown = await tab.run(`
      const note = ${note};
      const filename = note.querySelector('a[download]').download;
      return note.innerText.includes(filename);
    `);
    assert.equal(nameShown, false);
    const readout = await tab.run(`
      const note = ${note};
      const info = note.querySelector('.video-playback-info');
      if (!info) return null;
      const [size, time] = info.children;
      const frame = note.querySelector('.video-attachment-frame');
      const box = frame.getBoundingClientRect();
      const label = info.getBoundingClientRect();
      const corner = Math.abs(label.left - box.left - 4) < 1 &&
        Math.abs(label.top - box.top - 4) < 1 &&
        size.getBoundingClientRect().bottom <= time.getBoundingClientRect().top;
      const visible = () => info.checkVisibility({ opacityProperty: true });
      note.querySelector('.video-playback').getAnimations()[0].finish();
      const hidden = !visible();
      frame.dispatchEvent(new PointerEvent('pointermove'));
      const revealed = visible();
      const seek = note.querySelector('input[type=range]');
      const position = () => seek.ariaValueText
        .replace(/[\u2068\u2069]/g, '').replace(' of ', ' / ');
      seek.value = '50';
      seek.dispatchEvent(new Event('input'));
      const sought = time.textContent === position();
      note.querySelector('[aria-label="Stop video message"]').click();
      const reset = time.textContent.startsWith('00:00 / ') &&
        time.textContent === position();
      return { size: size.textContent, corner, hidden, revealed, sought,
        reset };
    `);
    if (tag === 'xxii-video-attachment') {
      assert.match(readout.size, /^\u2068<?\d+(?:\.\d+)?\u2069mb$/);
      assert.ok(readout.corner && readout.hidden && readout.revealed);
      assert.ok(readout.sought && readout.reset);
    } else {
      assert.equal(readout, null);
    }
    const corners = await tab.run(`
      const note = ${note};
      const frame = note.querySelector('.video-attachment-frame');
      frame.scrollIntoView({ block: 'center' });
      frame.dispatchEvent(new PointerEvent('pointermove'));
      const rect = frame.getBoundingClientRect();
      const hit = (x, y) => document.elementFromPoint(x, y)?.closest('button');
      return [
        hit(rect.right - 14, rect.top + 14)?.title,
        hit(rect.right - 14, rect.bottom - 14)?.title,
      ];
    `);
    assert.deepEqual(corners, ['Video actions', 'Enter full screen']);
    await harness.gesture(browser, tab.sessionId, `${toggle}.click();`);
    await tab.wait(`return document.fullscreenElement === ${note} &&
      ${toggle}.title === 'Exit full screen';`);
    const fullscreen = await tab.run(`
      const note = ${note};
      const video = note.querySelector('video');
      const { width, height } = video.getBoundingClientRect();
      const paused = video.paused;
      note.querySelector('.video-menu-toggle').click();
      const menu = note.querySelector('[role=menu]');
      const items = [...menu.querySelectorAll('[role=menuitem]')];
      const play = items.find((item) => item.textContent === 'Play');
      const box = play.getBoundingClientRect();
      const hit = document.elementFromPoint(box.x + 8, box.y + box.height / 2);
      play.click();
      return { paused, fillsScreen: width === innerWidth &&
        height === innerHeight, menu: play.contains(hit) };
    `);
    assert.deepEqual(fullscreen, {
      paused: true,
      fillsScreen: true,
      menu: true,
    });
    await tab.wait(`return !${note}.querySelector('video').paused;`);
    await tab.run(`
      const note = ${note};
      note.querySelector('.video-menu-toggle').click();
      const exit = note.querySelector('[role=menu] [data-icon=collapse]');
      exit.closest('button').click();
    `);
    await tab.wait(`return !document.fullscreenElement &&
      !${note}.querySelector('[role=menu]') &&
      ${toggle}.title === 'Enter full screen';`);
    await tab.run(`${note}.querySelector('video').pause();`);
  }
});

test(
  'contact, chat collection, and video publishing flows',
  {
    timeout: 210000,
  },
  async (t) => {
    await harness.startCallServer(t);
    const browser = await harness.launch(t, harness.MEDIA_FLAGS);
    const chat = await harness.general();
    const openChat = (tab) => harness.openChat(browser, tab.sessionId, chat);
    const ada = await open(t, browser, 'Ada');
    const lin = await open(t, browser, 'Lin');
    const adaId = await identify(ada);
    const linId = await identify(lin);
    const linDevice = await lin.run('return app.deviceId;');

    await t.test(
      'an accepted invite connects the direct chat before the first message',
      async () => {
        const url = await ada.run(`
      document.getElementById('contact-invite').click();
      return document.querySelector('[aria-label="Contact link"]').value;
    `);
        assert.equal(new URL(url).searchParams.get('contact'), adaId);
        await ada.run('document.querySelector("dialog[open]").close();');
        await browser.request('Page.navigate', { url }, lin.sessionId);
        await lin.wait(`return ${modal('Request contact')};`);
        await lin.wait(harness.READY);
        await lin.wait(`return app.contactsLoaded() && app.canUsePersonal() &&
          app.userId === ${q(linId)} && app.deviceId === ${q(linDevice)};`);
        await lin.run(`
          const alias = document.querySelector(
            'dialog[open] [aria-label="Your nickname"]',
          );
          if (alias) alias.value = 'Lin';
          ${choose('Send request')}
        `);
        await lin.wait(`return [...app.directList.values()].some(
          (item) => item.peer === ${q(adaId)} && item.sent);`);
        await ada.wait(`return [...app.directList.values()].some(
          (item) => item.peer === ${q(linId)} && item.state === 'incoming');`);
        await ada.run(`app.selectDirect(${q(linId)});`);
        await ada.wait(
          `return app.contactState(app.chat) === 'incoming' &&
            composerPart("#composer").classList.contains('hidden');`,
        );
        await ada.run(`
      [...document.querySelector('#contact-request').querySelectorAll('button')]
        .find((button) => button.textContent === 'Accept').click();
    `);
        await lin.wait(`return app.peerOf(app.chat) === ${q(adaId)} &&
          !app.contactState(app.chat) && app.windowOf(app.chat)?.loaded;`);
        await ada.wait(
          `return app.mesh.links.get(${q(linDevice)})?.connected;`,
          30000,
        );
        await lin.run(
          `chatComposer.input.value = 'Hello Ada'; await app.sendMessage();`,
        );
        await ada.wait(
          'return app.messageList.textContent.includes("Hello Ada");',
        );
      },
    );

    await t.test('mentions, saved messages and followed threads', async () => {
      await Promise.all([openChat(ada), openChat(lin)]);
      const text = 'A thread with a useful link https://example.com/';
      const id = await lin.run(
        chatScript(`return chatSend(app.chat, ${q(text)});`),
      );
      const shown = `app.render();
        return app.chat === ${q(chat)} && Boolean(app.itemOf(${q(id)}));`;
      await Promise.all([ada.wait(shown), lin.wait(shown)]);
      await ada.wait('return app.canUsePersonal();');
      await ada.run(`
        await app.personal.refresh('saved-messages');
        app.bookmarkMessage(${q(id)});
        app.followMessage(${q(id)});
      `);
      await ada.wait(savedText(text));
      await ada.wait(`
        const entity = 'followed-threads';
        const target = entity + ':' + app.chat + '/' + ${q(id)};
        const { items } = await app.api.personal.query({ entity, target });
        return items[0]?.value?.on === true;
      `);
      await ada.run('app.collections.openSaved();');
      await ada.wait(collectionText('useful link'));
      const noteLayout = await ada.run(`
        const screen = document.querySelector('#collections-view');
        const note = screen.querySelector('footer .composer textarea');
        const chat = chatComposer.input;
        const find = screen.querySelector('.search input');
        const chatFind = document.getElementById('search-input');
        const same = (a, b, properties) => properties.every((property) =>
          getComputedStyle(a)[property] === getComputedStyle(b)[property]);
        note.value = 'A note';
        note.form.requestSubmit();
        find.value = 'useful link';
        find.dispatchEvent(new Event('input'));
        const result = {
          note: same(note, chat, ['padding', 'backgroundColor', 'lineHeight']),
          footer: Boolean(note.form.querySelector('button.send[type=submit]')),
          find: same(find, chatFind, ['backgroundColor', 'padding']),
          matches: screen.querySelectorAll('.collection-entry').length,
        };
        find.value = '';
        find.dispatchEvent(new Event('input'));
        return result;
      `);
      assert.deepEqual(noteLayout, {
        note: true,
        footer: true,
        find: true,
        matches: 1,
      });
      await ada.wait(savedText('A note'));
      await ada.wait(collectionText('A note'));
      await ada.run(`
        const screen = document.querySelector('#collections-view');
        const entries = [...screen.querySelectorAll('.collection-entry')];
        entries.find((entry) => entry.textContent.includes('A note')).click();
        const note = screen.querySelector('textarea');
        note.value = 'Edited note';
        note.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      `);
      await ada.wait(savedText('Edited note'));
      await ada.wait(collectionText('Edited note'));
      await ada.run(
        `document.dispatchEvent(new KeyboardEvent('keydown',
          { key: 'Escape', bubbles: true }));`,
      );
      await ada.wait(`return !document.querySelector(${q(COLLECTIONS)});`);
      await lin.wait(`
        return app.listContacts().some(({ peer, nick }) =>
          peer === ${q(adaId)} && nick === 'Ada');
      `);
      await lin.run(`
        app.startReply(${q(id)});
        const input = chatComposer.input;
        input.value = 'A reply for ';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.setSelectionRange(input.value.length, input.value.length);
        composerPart("#mention-btn").click();
        document.querySelector('dialog[open] select').value = ${q(adaId)};
      `);
      await lin.run(choose('Insert mention'));
      assert.equal(
        await lin.run('return chatComposer.input.value;'),
        'A reply for @Ada ',
      );
      await lin.run('await app.sendMessage();');
      await ada.wait(`
        app.render();
        const link = document.querySelector('.message.mentioned .content a');
        const id = link?.closest('.message').dataset.id;
        return link?.textContent === '@Ada' &&
          app.recordOf(id)?.replyTo === ${q(id)};
      `);
      assert.equal(
        await ada.run(`
          const link = document.querySelector('.message.mentioned .content a');
          const id = link.closest('.message').dataset.id;
          return app.recordOf(id).content;
        `),
        'A reply for @Ada',
      );
      await ada.run('app.collections.openFollowed();');
      await ada.wait(collectionText('1 new'));
      await ada.run(`
      await app.collections.openMedia();
      const category = document.querySelector('#collections-view select');
      category.value = 'Links';
      category.dispatchEvent(new Event('change'));
    `);
      await ada.wait(
        `const link = document.querySelector(${q(`${COLLECTIONS} a`)});
         return link?.href === 'https://example.com/';`,
      );
      await ada.run(choose('Go to message', COLLECTIONS));
      await ada.wait(`return !document.querySelector(${q(COLLECTIONS)});`);
    });

    await t.test('typed and saved mentions display as @handles', async () => {
      const [typed, legacy, saved] = await lin.run(
        chatScript(`const text = 'Hello @Ada, #Ada, mail@Ada and \`@Ada\`';
          const plain = await chatSend(app.chat, text);
          const old = await chatSend(app.chat,
            'Legacy [@Ada](/?mention=${adaId})');
          const mentions = [['#ada', '${adaId}']];
          const saved = await chatSend(app.chat, 'Saved #Ada', { mentions });
          return [plain, old, saved];`),
      );
      assert.ok(typeof typed === 'string' && typeof legacy === 'string');
      await openChat(ada);
      await ada.wait(`
          app.render();
          const row = app.itemOf(${q(typed)});
          const old = app.itemOf(${q(legacy)});
          return row?.classList.contains('mentioned') &&
            row.querySelectorAll('.content a').length === 1 &&
            Boolean(old?.querySelector('.content a')) &&
            Boolean(app.itemOf(${q(saved)})?.querySelector('.content a'));
        `);
      const tags = await ada.run(`
        return [${q(typed)}, ${q(legacy)}, ${q(saved)}].map((id) =>
          app.itemOf(id).querySelector('.content a').textContent);
      `);
      assert.deepEqual(tags, ['@Ada', '@Ada', '@Ada']);
      assert.equal(
        await ada.run(
          `return app.itemOf(${q(typed)}).querySelector('code').textContent;`,
        ),
        '@Ada',
      );
      await ada.run(`app.followMessage(${q(typed)});`);
      await ada.wait(
        `return app.personal.read('followed-threads').length === 2;`,
      );
      await ada.run('app.collections.openFollowed();');
      await ada.wait(collectionText('1 new'));
      await ada.wait(collectionText('Hello @Ada'));
      await ada.run('app.closeCollections();');
      await ada.wait(`return !document.querySelector(${q(COLLECTIONS)});`);
    });

    await t.test(
      'inline voice and circle recordings arrive as playable chat media',
      async () => {
        await browser.request('Page.bringToFront', {}, ada.sessionId);
        await Promise.all([openChat(ada), openChat(lin)]);
        await ada.wait(`
          return !document.hidden && chatComposer.input.checkVisibility() &&
            !composerPart('#voice-note').disabled;
        `);
        const inline = '#composer-media';
        const pressMic = () => ada.run('composerPart("#voice-note").click();');
        const pressCamera = () =>
          ada.run('composerPart("#video-note").click();');
        const toggleFormat = () =>
          ada.run(`document.querySelector('.pending-voice-format').click();`);
        await ada.run(`
          window.languageCheck = Promise.withResolvers();
          window.LanguageModel = {
            availability: () => window.languageCheck.promise,
          };
          const devices = navigator.mediaDevices;
          window.noteCapture = devices.getUserMedia;
          devices.getUserMedia = async function (options) {
            const stream = await window.noteCapture.call(this, options);
            window.noteTracks = stream.getTracks();
            return new Promise((resolve) => {
              window.notePermission = () => resolve(stream);
            });
          };
          document.querySelector('#voice-note').click();
        `);
        await ada.wait('return Boolean(window.notePermission);');
        await pressMic();
        await ada.run(`
          navigator.mediaDevices.getUserMedia = window.noteCapture;
          window.notePermission();
        `);
        await ada.wait(`return window.noteTracks.every((track) =>
          track.readyState === 'ended');`);
        await ada.run(`
          window.languageCheck.resolve('unavailable');
          const devices = navigator.mediaDevices;
          window.voiceCaptureCalls = 0;
          devices.getUserMedia = async function (options) {
            const stream = await window.noteCapture.call(this, options);
            if (!options.video) {
              window.voiceCaptureCalls++;
              window.voiceRecordingTrack = stream.getAudioTracks()[0];
            }
            return stream;
          };
          app.settings.appearance.set('dictationLanguage', 'uk-UA');
          ${audioLanguage('es')}
          window.SpeechRecognition = class {
            start(track) {
              window.voiceRecognition = this;
              window.voiceRecognitionTrack = track;
              if (window.failVoiceRecognition) {
                queueMicrotask(() => this.onerror({ error: 'network' }));
                return;
              }
              const transcript = 'Voice draft text';
              const result = Object.assign([{ transcript }], { isFinal: true });
              queueMicrotask(() => {
                this.onstart();
                const required = window.requireVoiceLanguage;
                if (required && this.lang !== required) return;
                this.onresult({ results: [result] });
              });
            }
            stop() {
              if (voiceRecognitionTrack !== voiceRecordingTrack) {
                queueMicrotask(() => this.onend());
                return;
              }
              window.trackLiveAtStop = voiceRecognitionTrack.readyState;
              window.finishVoiceRecognition = () => this.onend();
            }
            abort() {}
          };
        `);
        for (const [kind, selector] of [
          ['voice', 'audio'],
          ['circle', 'video'],
        ]) {
          await browser.request('Page.bringToFront', {}, ada.sessionId);
          const trigger = kind === 'voice' ? '#voice-note' : '#video-note';
          const direct = await ada.run(`
            document.querySelector(${q(trigger)}).click();
            return chatComposer.input.checkVisibility() &&
              !document.querySelector('dialog[open]');
          `);
          assert.equal(direct, true);
          await ada.wait(statusIs('Recording', inline));
          if (kind === 'voice') {
            const recording = await ada.run(`
              return [composerPart("#voice-note").ariaLabel,
                document.activeElement.id,
                chatComposer.mediaHost.querySelectorAll('button').length];
            `);
            assert.deepEqual(recording, ['Stop recording', 'voice-note', 0]);
          }
          await delay(650);
          if (kind === 'circle') {
            assert.deepEqual(
              await ada.run(`
                return [composerPart('#video-note').ariaLabel,
                  chatComposer.mediaHost.querySelectorAll('button').length];
              `),
              ['Stop video recording', 0],
            );
            await pressCamera();
          } else {
            await pressMic();
          }
          await ada.wait('return app.pendingOf(app.chat).length === 1;');
          const attached = await ada.run(`
            return !chatComposer.mediaHost.firstElementChild &&
              app.pendingOf(app.chat).length === 1;
          `);
          assert.equal(attached, true);
          if (kind === 'voice') {
            const combined = await ada.run(`
              return [composerPart("#speech-input").hidden,
                window.voiceCaptureCalls,
                window.voiceRecognitionTrack === window.voiceRecordingTrack,
                window.voiceRecognition.lang, window.trackLiveAtStop,
                window.voiceRecordingTrack.readyState,
                chatComposer.input.value];
            `);
            assert.deepEqual(combined, [
              true,
              1,
              true,
              'uk-UA',
              'live',
              'ended',
              '',
            ]);
            assert.equal(await ada.run('return !window.languageSample;'), true);
            const player = await ada.run(`
              const note = document.querySelector('.pending-voice');
              const audio = note.querySelector('audio');
              const status = note.querySelector('.pending-voice-status');
              return [audio.hidden, audio.controls, status.textContent];
            `);
            assert.deepEqual(player, [true, false, 'Transcribing…']);
            await ada.run('window.finishVoiceRecognition();');
            await ada.wait(
              `return !document.querySelector('.pending-voice-format').hidden;`,
            );
            assert.equal(
              await ada.run(`
              const note = document.querySelector('.pending-voice');
              const buttons = note.querySelectorAll('button');
              const styles = [...buttons].map((button) => {
                const { height, borderRadius, backgroundColor } =
                  getComputedStyle(button);
                return [height, borderRadius, backgroundColor].join('|');
              });
              return buttons.length === 4 && new Set(styles).size === 1;
            `),
              true,
            );
            await ada.run(
              `chatComposer.input.value = 'Draft prefix'; app.saveDraft();`,
            );
            await toggleFormat();
            assert.equal(
              await ada.run('return chatComposer.input.value;'),
              'Draft prefix\nVoice draft text',
            );
            await ada.run(`
              const input = chatComposer.input;
              input.setRangeText('New ', 0, 0, 'end');
              input.dispatchEvent(new Event('input', { bubbles: true }));
            `);
            await toggleFormat();
            assert.equal(
              await ada.run('return chatComposer.input.value;'),
              'New Draft prefix',
            );
            await ada.run(`chatComposer.input.value = ''; app.saveDraft();`);
          } else {
            await checkVideo(ada, '.pending-video .circle-note');
          }
          await ada.run('await app.sendMessage();');
          await browser.request('Page.bringToFront', {}, lin.sessionId);
          if (kind === 'voice') {
            await browser.request(
              'Emulation.setDeviceMetricsOverride',
              { width: 390, height: 780, deviceScaleFactor: 1, mobile: false },
              lin.sessionId,
            );
            await lin.wait(String.raw`
              const time = document.querySelector('.voice-note .note-time');
              return /^\d{2}:\d{2}$/.test(time?.textContent);
            `);
            const controls = await lin.run(`
              const note = document.querySelector('.voice-note');
              const audio = note.querySelector('audio');
              const play = note.querySelector('.note-play');
              const speed = note.querySelector('.note-speed');
              const { parentNode, nextSibling } = note;
              note.remove();
              parentNode.insertBefore(note, nextSibling);
              const stable = note.localName === 'xxii-voice-note' &&
                note.querySelector('audio') === audio &&
                note.querySelector('.note-play') === play;
              const before = [audio.hidden, audio.controls, play.ariaLabel];
              const size = (button) => button.getBoundingClientRect().height;
              const transcript = note.querySelector('.speech-tool');
              const matched = size(speed) === size(transcript);
              speed.click();
              const menu = document.querySelector('.chat-media-menu');
              const top = speed.getBoundingClientRect().top;
              const above = menu.getBoundingClientRect().bottom <= top;
              const options = [...menu.querySelectorAll('.menu-item')];
              const selected = menu.querySelector('[aria-checked=true]');
              options.find((item) =>
                item.textContent.replace(/[\u2068\u2069]/g, '') === '0.5×'
              ).click();
              play.click();
              return [...before, above,
                selected.textContent.replace(/[\u2068\u2069]/g, ''),
                matched, stable];
            `);
            assert.deepEqual(controls, [
              true,
              false,
              'Play voice message',
              true,
              '1×',
              true,
              true,
            ]);
            await browser.request(
              'Emulation.clearDeviceMetricsOverride',
              {},
              lin.sessionId,
            );
          } else {
            await lin.wait(`
              const player = document.querySelector('.circle-note video');
              player?.scrollIntoView({ block: 'center' });
              return player?.readyState > 0 && player.videoWidth > 0;
            `);
            assert.equal(
              await lin.run(`
                const box = document.querySelector('.circle-note');
                const player = box.querySelector('video');
                const source = player.src;
                const { parentNode, nextSibling } = box;
                box.remove();
                parentNode.insertBefore(box, nextSibling);
                const { width, height } = player.getBoundingClientRect();
                return box.localName === 'xxii-circle-note' &&
                  box.querySelector('video') === player &&
                  player.src === source && player.paused &&
                  player.checkVisibility() &&
                  width === height && width > 0 &&
                  box.querySelector('button').textContent === '';
              `),
              true,
            );
            await lin.run('document.querySelector(".circle-toggle").click();');
            await lin.wait(
              'return !document.querySelector(".circle-note video").paused;',
            );
            await browser.request('Page.bringToFront', {}, lin.sessionId);
            await checkVideo(lin, '.attachments .circle-note');
          }
          await lin.wait(
            `const media = document.querySelector('.${kind}-note ${selector}');
             return media.readyState > 0;`,
          );
          if (kind === 'voice') {
            await lin.wait(`const play =
              document.querySelector('.voice-note .note-play');
              return play.ariaLabel === 'Pause voice message';`);
            const playback = await lin.run(`
              const note = document.querySelector('.voice-note');
              const speed = note.querySelector('.note-speed');
              const player = note.querySelector('audio');
              const play = note.querySelector('.note-play');
              play.click();
              const seek = note.querySelector('.note-seek');
              seek.value = 50;
              seek.dispatchEvent(new Event('input'));
              const position = player.currentTime / player.duration;
              const time = note.querySelector('.note-time').textContent;
              return [speed.textContent.replace(/[\u2068\u2069]/g, ''),
                player.playbackRate, player.paused,
                player.hidden, Math.round(position * 100), time];
            `);
            assert.deepEqual(playback.slice(0, 5), [
              '0.5×',
              0.5,
              true,
              true,
              50,
            ]);
            assert.match(playback[5], /^\d{2}:\d{2}$/);
            await lin.run(`
              window.LanguageModel = {
                availability: async () => 'unavailable',
              };
              window.SpeechRecognition = class {
                start() {
                  window.transcribedLanguage = this.lang;
                  const count = window.voiceTranscriptions ?? 0;
                  window.voiceTranscriptions = count + 1;
                  const transcript = 'Voice message transcript';
                  const result = Object.assign([{ transcript }],
                    { isFinal: true });
                  queueMicrotask(() => {
                    this.onstart();
                    if (window.languageSample) {
                      this.onresult({ results: [result] });
                    }
                  });
                }
                stop() { queueMicrotask(() => this.onend()); }
                abort() {}
              };
              document.querySelector('.voice-note .speech-tool').click();
            `);
            await lin.wait(`const text = document.querySelector('.voice-note')
              .querySelector('.speech-transcript-status').textContent;
              return text === 'No transcript was detected';`);
            await lin.run(`
              ${audioLanguage('fr')}
              const toggle = document.querySelector('.voice-note .speech-tool');
              toggle.click();
              toggle.click();
            `);
            await lin.wait(`return document.querySelector('.voice-note')
              .querySelector('.speech-transcript').textContent ===
              'Voice message transcript';`);
            const transcript = await lin.run(`
              const note = document.querySelector('.voice-note');
              const toggle = note.querySelector('.speech-tool');
              const output = note.querySelector('.speech-transcript');
              toggle.click();
              const hid = output.hidden;
              toggle.click();
              return [hid, output.hidden, window.voiceTranscriptions];
            `);
            assert.deepEqual(transcript, [true, false, 2]);
            const [lang, preferred, mime, duration] = await lin.run(`
              const select = document.querySelector('#dictation-language');
              select.dispatchEvent(new Event('focus'));
              return [window.transcribedLanguage, select.options[1].value,
                ...window.languageSample];
            `);
            assert.equal(lang, 'fr-FR');
            assert.equal(preferred, lang);
            assert.match(mime, /^audio\//);
            assert.ok(duration > 0);
          }
        }
        await browser.request('Page.bringToFront', {}, ada.sessionId);
        await pressCamera();
        await ada.wait(statusIs('Recording', inline));
        await delay(300);
        await pressCamera();
        await ada.wait('return app.pendingOf(app.chat).length === 1;');
        await ada.run(choose('×', '.pending-video'));
        await ada.wait('return app.pendingOf(app.chat).length === 0;');
        await ada.run(`
          window.failVoiceRecognition = true;
          document.querySelector('#voice-note').click();
        `);
        await ada.wait(statusIs('Recording', inline));
        await delay(300);
        await pressMic();
        await ada.wait('return app.pendingOf(app.chat).length === 1;');
        const fallback = await ada.run(`
          return [app.pendingOf(app.chat).length, chatComposer.input.value];
        `);
        assert.deepEqual(fallback, [1, '']);
        await ada.run(choose('×', '.pending-voice'));
        await ada.wait('return app.pendingOf(app.chat).length === 0;');
        await ada.run(`
          window.failVoiceRecognition = false;
          window.requireVoiceLanguage = 'de-DE';
          app.settings.appearance.set('dictationLanguage', '');
          document.querySelector('#voice-note').click();
        `);
        await ada.wait(statusIs('Recording', inline));
        await delay(300);
        await pressMic();
        await ada.wait('return app.pendingOf(app.chat).length === 1;');
        await ada.wait(`
          const panel = document.querySelector('.pending-voice');
          return panel.querySelector('.transcript-language select') &&
            panel.querySelector('.pending-voice-status').textContent ===
              'No transcript was detected';
        `);
        await ada.run(retryLanguage('.pending-voice', 'de-DE'));
        await ada.wait(
          `return !document.querySelector('.pending-voice-format').hidden;`,
        );
        const [lang, saved, mime, duration] = await ada.run(`
          const { dictationLanguage } = app.settings.appearance.settings;
          return [window.voiceRecognition.lang, dictationLanguage,
            ...window.languageSample];
        `);
        assert.equal(lang, 'de-DE');
        assert.equal(saved, lang);
        assert.match(mime, /^audio\//);
        assert.ok(duration > 0);
        await toggleFormat();
        await ada.run(`
          const input = chatComposer.input;
          input.setRangeText('Edited', 0, 5, 'end');
          input.dispatchEvent(new Event('input', { bubbles: true }));
        `);
        await toggleFormat();
        await toggleFormat();
        assert.equal(
          await ada.run('return chatComposer.input.value;'),
          'Edited draft text',
        );
        await ada.run(`
          navigator.mediaDevices.getUserMedia = window.noteCapture;
          await app.sendMessage();
        `);
        await lin.wait(`
          const messages = [...app.messageList.querySelectorAll('.message')];
          const message = messages.find((row) =>
            row.querySelector('.content')?.textContent === 'Edited draft text');
          return message && !message.querySelector('.attachments .voice-note');
        `);
      },
    );

    await t.test(
      'inline video URLs follow the viewport and reconnect safely',
      async () => {
        await browser.request('Page.bringToFront', {}, ada.sessionId);
        await ada.run(`
          const { ChatMedia } = await import('/chat-media.js');
          const media = new ChatMedia();
          const host = document.createElement('section');
          host.id = 'media-stress';
          host.style.cssText = 'position:fixed;inset:0;z-index:50;' +
            'overflow:auto';
          document.body.append(host);
          const local = new File(['video'], 'test.mp4', { type: 'video/mp4' });
          window.stressVideos = Array.from({ length: 240 }, () => {
            const video = media.previewVideo(local, false);
            host.append(video);
            return video;
          });
          window.stressHost = host;
          window.pendingVideos = [];
          const file = { name: local.name, mime: local.type, size: local.size };
          window.delayedVideo = media.create(file, (signal) => {
            const { promise, resolve } = Promise.withResolvers();
            pendingVideos.push({ signal, resolve: () => resolve(local) });
            return promise;
          });
          delayedVideo.style.cssText = 'position:fixed;inset:0';
          window.latestVideo = media.previewVideo(local, true);
          latestVideo.style.cssText = delayedVideo.style.cssText;
        `);
        for (const index of [0, 80, 160, 239]) {
          await ada.run(`stressVideos[${index}].scrollIntoView();`);
          await ada.wait(`return Boolean(stressVideos[${index}].url);`);
          const active = await ada.run(`
            return stressVideos.filter(({ url }) => url).length;`);
          assert.ok(active <= 12, `${active} video URLs retained`);
        }
        const disconnected = await ada.run(`
          const local = stressVideos.at(-1);
          window.previousUrl = local.url;
          local.remove();
          return Boolean(previousUrl);
        `);
        assert.equal(disconnected, true);
        await ada.wait(`return !stressVideos.at(-1).url;`);
        await ada.run(`
          const local = stressVideos.at(-1);
          stressHost.append(local);
          local.scrollIntoView();
        `);
        await ada.wait(`const { url } = stressVideos.at(-1);
          return url && url !== previousUrl;`);
        await ada.run('stressHost.remove();');
        await ada.wait('return stressVideos.every(({ url }) => !url);');
        await ada.run('document.body.append(delayedVideo);');
        await ada.wait('return pendingVideos.length === 1;');
        await ada.run('delayedVideo.remove();');
        await ada.wait('return pendingVideos[0].signal.aborted;');
        await ada.run('document.body.append(delayedVideo);');
        await ada.wait('return pendingVideos.length === 2;');
        const obsolete = await ada.run(`
          pendingVideos[0].resolve();
          await new Promise(requestAnimationFrame);
          return delayedVideo.url;
        `);
        assert.equal(obsolete, '');
        await ada.run(`
          window.playedVideos = [];
          for (const [view, name] of [[delayedVideo, 'late'],
            [latestVideo, 'latest']]) {
            view.player.play = async () => { playedVideos.push(name); };
          }
          delayedVideo.querySelector('.video-attachment-toggle').click();
          document.body.append(latestVideo);
        `);
        await ada.wait('return Boolean(latestVideo.url);');
        await ada.run(`
          latestVideo.querySelector('.video-attachment-toggle').click();
          pendingVideos[1].resolve();
        `);
        await ada.wait('return Boolean(delayedVideo.url);');
        assert.deepEqual(await ada.run('return playedVideos;'), ['latest']);
        await ada.run('delayedVideo.remove(); latestVideo.remove();');
        await ada.wait('return !delayedVideo.url && !latestVideo.url;');
      },
    );

    await t.test(
      'publish, caption search, timestamp and personal video lists',
      async () => {
        await Promise.all([openChat(ada), openChat(lin)]);
        await browser.request('Page.bringToFront', {}, ada.sessionId);
        await ada.run(`document.querySelector('#recordings-btn').click();`);
        await ada.wait('return app.recordingsView.isOpen;');
        await ada.run(`
      const clip = await (${fixture})('video/mp4');
      const data = new DataTransfer();
      const file = new File([clip], 'Training.mp4', { type: 'video/mp4' });
      data.items.add(file);
      const input = document.querySelector('#recordings-files');
      input.files = data.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    `);
        await ada.wait('return document.querySelector(".recording-more");');
        await ada.run(`
      document.querySelector('.recording-more').click();
      document.querySelector('.recording-menu [data-action="publish"]').click();
    `);
        await ada.wait(`return ${modal('Publish video')};`);
        await ada.run(`
      const modal = document.querySelector('dialog[open]');
      modal.querySelector('input:not([type=file])').value = 'A lesson';
      modal.querySelector('textarea[placeholder]').value = '00:02 Next step';
      const caption = ['WEBVTT', '', '00:00:01.500 --> 00:00:03.000',
        'Search this line'].join('\\n');
      const data = new DataTransfer();
      data.items.add(new File([caption], 'training.vtt', { type: 'text/vtt' }));
      const field = modal.querySelector('input[type=file]');
      field.files = data.files;
      field.dispatchEvent(new Event('change'));
    `);
        await ada.wait(statusIs('1 captions loaded'));
        await ada.run(`
      [...document.querySelectorAll('dialog[open] button')]
        .find((button) => button.textContent === 'Publish').click();
    `);
        await ada.wait('return app.draft.files.length === 1;');
        await ada.run('await app.sendMessage();');
        await browser.request('Page.bringToFront', {}, lin.sessionId);
        const link = `[...document.querySelectorAll('a[href^="/watch.html?"]')]
          .find((node) => node.getAttribute('aria-label')
            .replace(/[\\u2068\\u2069]/g, '')
            .startsWith('Watch A lesson'))`;
        await lin.wait(`return Boolean(${link});`, 25000);
        const url = await lin.run(`return ${link}.href;`);
        const watch = new URL(url);
        assert.equal(watch.searchParams.get('chat'), chat);
        assert.match(watch.searchParams.get('details'), /^[0-9a-f]{64}$/);
        watch.searchParams.set('t', '1.5');
        const viewer = await open(
          t,
          browser,
          'Viv',
          watch.pathname + watch.search + watch.hash,
        );
        await viewer.wait(
          `return document.querySelector('#watch-player')?.readyState > 0;`,
          25000,
        );
        await viewer.run(`
          const image = new Image();
          image.src = document.querySelector('#watch-player').poster;
          await image.decode();
          return true;
        `);
        await viewer.wait(
          'return document.querySelector("#watch-player").currentTime >= 1.45;',
        );
        await viewer.wait(`
          return document.querySelector('#watch-later')?.disabled === false;
        `);
        await viewer.run(`
      document.querySelector('#watch-later').click();
      document.querySelector('#watch-playlist').click();
      document.querySelector('dialog[open] input').value = 'Lessons';
      [...document.querySelectorAll('dialog[open] button')]
        .find((button) => button.textContent === 'Save to playlist').click();
      const search = document.querySelector('.video-transcript input');
      search.value = 'search this';
      search.dispatchEvent(new Event('input'));
      return true;
    `);
        await viewer.wait(`
          return !document.querySelector('dialog[open]') &&
            document.querySelector('#watch-later')?.ariaPressed === 'true';
        `);
        assert.match(
          await viewer.run(
            `const list = document.querySelector('.video-transcript-list');
             return list.textContent;`,
          ),
          /Search this line/,
        );
        await viewer.run(`
      document.querySelector('.video-chapters button').click();
      const video = document.querySelector('#watch-player');
      await video.play();
    `);
        await viewer.wait(`
          return document.querySelector('#watch-player').currentTime > 2;
        `);
        await viewer.run(`
      document.querySelector('#watch-player').pause();
    `);
        const reply = await viewer.run(
          'return document.querySelector("#watch-discuss").href;',
        );
        const route = new URL(reply);
        assert.equal(route.searchParams.get('chat'), chat);
        assert.equal(
          route.searchParams.get('message'),
          watch.searchParams.get('message'),
        );
        assert.ok(Number(route.searchParams.get('at')) >= 2);
        await browser.request('Page.navigate', { url: reply }, lin.sessionId);
        await lin.wait(
          `const text = chatComposer.input.value;
          return text.includes(${q(watch.searchParams.get('blob'))}) &&
            text.includes('&t=');`,
        );
        await viewer.run(`
          ${audioLanguage('ja-JP')}
          window.SpeechRecognition = class {
            static async available() { return 'available'; }
            start(track) {
              window.transcriptTrack = track.kind;
              window.transcribedLanguage = this.lang;
              const transcript = 'Shared video speech';
              const result = Object.assign([{ transcript }], { isFinal: true });
              queueMicrotask(() => {
                this.onstart();
                if (this.lang === 'fr-FR') this.onresult({ results: [result] });
              });
            }
            stop() { queueMicrotask(() => this.onend()); }
            abort() {}
          };
          document.querySelector('#watch-transcribe').click();
        `);
        await viewer.wait('return window.transcriptTrack === "audio";');
        await viewer.wait(
          `
            const output = document.querySelector('#watch-transcript');
            return Boolean(output.querySelector('.transcript-language'));
        `,
          25000,
        );
        await viewer.run(retryLanguage('#watch-transcript', 'fr-FR'));
        await viewer.wait(`
          const output = document.querySelector('#watch-transcript');
          return !output.hidden && output.textContent === 'Shared video speech';
        `);
        const readWatchLanguage = `
          const { Metacom } = await import('/metacom.js');
          const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
          const worker = navigator.serviceWorker.controller;
          const url = protocol + '//' + location.host;
          const client = Metacom.create(url, { worker });
          const { items } = await client.api.personal.query({
            entity: 'app-settings',
            target: 'app-settings:main',
          });
          const saved = items[0]?.value?.dictationLanguage;
        `;
        await viewer.wait(`${readWatchLanguage} return saved === 'fr-FR';`);
        const [lang, saved, mime, duration] = await viewer.run(`
          ${readWatchLanguage}
          return [window.transcribedLanguage, saved,
            ...window.languageSample];
        `);
        assert.equal(lang, 'fr-FR');
        assert.equal(saved, lang);
        assert.match(mime, /^audio\//);
        assert.ok(duration > 0 && duration <= 8.5);
        await viewer.run(
          `document.querySelector('#watch-transcribe').click();`,
        );
        await viewer.wait(
          `return document.querySelector('#watch-transcript').hidden;`,
        );
        await viewer.run(`
          const video = document.querySelector('#watch-player');
          video.pause();
          video.currentTime = 2;
        `);
        await viewer.wait(`
          const video = document.querySelector('#watch-player');
          return !video.seeking && video.currentTime === 2;
        `);
        await viewer.run(`
          document.querySelector('#watch-continue').click();
        `);
        await viewer.wait(collectionText('A lesson'));
        await viewer.wait(`
          const view = document.querySelector('#collections-view');
          const row = view?.querySelector('.collection-video');
          const poster = row?.querySelector('img');
          return row?.querySelector('progress')?.value === 2000 &&
            poster?.src.startsWith('blob:') && poster.naturalWidth > 0;
        `);
        const resume = await viewer.run(`
          return document.querySelector('.collection-video-link').href;
        `);
        assert.equal(new URL(resume).searchParams.get('t'), '2');
        await viewer.run(choose('List', COLLECTIONS));
        await viewer.wait(`
          return document.querySelector('#collections-view .collection-list')
            ?.dataset.layout === 'list';
        `);
      },
    );
    assert.deepEqual(browser.errors, []);
  },
);
