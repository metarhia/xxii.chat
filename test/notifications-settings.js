'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');

const harness = require('./harness.js');
const { selectHostedChannel } = require('./fixtures/hosted-channel.js');

const {
  ORIGIN,
  launch,
  startCallServer,
  front,
  CALL_FLAGS,
  READY_SW: READY,
  JOIN,
  JOINED,
} = harness;

const GENERAL = JSON.stringify('general');

const SPY = `if (window.__spy) return true;
  const Real = window.AudioContext;
  const spy = { peaks: [], contexts: 0, asked: 0 };
  window.__spy = spy;
  window.AudioContext = class extends Real {
    constructor(...args) {
      super(...args);
      spy.contexts++;
    }
    createGain() {
      const gain = super.createGain();
      const param = gain.gain;
      const ramp = param.exponentialRampToValueAtTime.bind(param);
      param.exponentialRampToValueAtTime = (value, time) => {
        spy.peaks.push(value);
        return ramp(value, time);
      };
      return gain;
    }
  };
  const request = Notification.requestPermission.bind(Notification);
  Notification.requestPermission = (...args) => {
    spy.asked++;
    return request(...args);
  };
  return true;`;

const setPermission = (browser, browserContextId, setting) =>
  browser.request('Browser.setPermission', {
    origin: ORIGIN,
    browserContextId,
    permission: { name: 'notifications' },
    setting,
  });

const createPeer = async (t, browser, options = {}) => {
  const created = await browser.request('Target.createBrowserContext');
  const { browserContextId } = created;
  t.after(() =>
    browser
      .request('Target.disposeBrowserContext', { browserContextId })
      .catch(() => undefined),
  );
  const tabs = [];
  const open = async (url = `${ORIGIN}/`) => {
    const params = { url: 'about:blank', browserContextId };
    const { targetId } = await browser.request('Target.createTarget', params);
    const attach = { targetId, flatten: true };
    const target = await browser.request('Target.attachToTarget', attach);
    const { sessionId } = target;
    await browser.request('Runtime.enable', {}, sessionId);
    await browser.request('Page.enable', {}, sessionId);
    if (options.nick) {
      const source = harness.nickScript(options.nick);
      await browser.request(
        'Page.addScriptToEvaluateOnNewDocument',
        { source },
        sessionId,
      );
    }
    await browser.request('Page.bringToFront', {}, sessionId);
    if (options.phone) {
      const metrics = { width: 390, height: 844, mobile: true };
      await browser.request(
        'Emulation.setDeviceMetricsOverride',
        { deviceScaleFactor: 1, ...metrics },
        sessionId,
      );
    }
    await browser.request('Page.navigate', { url }, sessionId);
    await harness.wait(browser, sessionId, READY, 30000);
    tabs.push(sessionId);
    return sessionId;
  };
  const away = async () => {
    const params = { url: 'about:blank', browserContextId };
    const { targetId } = await browser.request('Target.createTarget', params);
    const attach = { targetId, flatten: true };
    const target = await browser.request('Target.attachToTarget', attach);
    return target.sessionId;
  };
  return { browserContextId, open, away, tabs };
};

const settingsOf = (browser, session) =>
  harness.run(browser, session, 'return app.settings.appearance.settings;');

const preferences = (fields) =>
  `const appearance = app.settings.appearance;
  return Object.entries(${JSON.stringify(fields)})
    .every(([field, value]) => appearance.set(field, value));`;

const switchOf = (name) => `document.querySelector(
  '[data-page="notifications"] [data-notify="${name}"]')`;

const rowText = (name) => `${switchOf(name)}.closest('.row')
  .querySelector('.row-note').textContent`;

test('notification settings', { timeout: 240000 }, async (t) => {
  await startCallServer(t);
  const browser = await launch(t, CALL_FLAGS);
  const peer = await createPeer(t, browser);
  const id = peer.browserContextId;
  const session = await peer.open();
  const run = (body) => harness.run(browser, session, body);
  const wait = (body, ms) => harness.wait(browser, session, body, ms);
  const toggle = (name) => run(`${switchOf(name)}.click(); return true;`);
  const status = () =>
    run(`return document.querySelector(
      '[data-group="permission"] .row-value').textContent;`);
  const permissionNote = () =>
    run(`return document.querySelector(
      '[data-group="permission"] .row-note').textContent;`);
  const allow = `document.querySelector(
    '[data-group="permission"] button')`;

  await run(SPY);
  await run(`app.openSettings('notifications'); return true;`);
  await wait(`return app.settings.isOpen &&
    document.querySelector('[data-page="notifications"]').offsetHeight > 0;`);

  await t.test('the section follows Appearance in the list', async () => {
    const order = await run(
      `return [...document.querySelectorAll('.settings-list button')]
        .map((button) => button.dataset.section).slice(0, 4);`,
    );
    assert.deepEqual(order, [
      'profile',
      'appearance',
      'notifications',
      'media',
    ]);
    const title = await run(
      `return document.querySelector('#settings-section-name').textContent;`,
    );
    assert.equal(title, 'Notifications');
  });

  await t.test('the permission row shows every state', async () => {
    await setPermission(browser, id, 'prompt');
    await wait(`return Notification.permission === 'default';`);
    await wait(`return document.querySelector(
      '[data-group="permission"] .row-value').textContent === 'not asked';`);
    assert.equal(await run(`return !${allow}.hidden;`), true);
    await setPermission(browser, id, 'denied');
    await wait(`return document.querySelector(
      '[data-group="permission"] .row-value').textContent === 'blocked';`);
    assert.equal(await run(`return ${allow}.hidden;`), true);
    assert.match(await permissionNote(), /site settings/);
    await setPermission(browser, id, 'granted');
    await wait(`return document.querySelector(
      '[data-group="permission"] .row-value').textContent === 'allowed';`);
    assert.equal(await run(`return ${allow}.hidden;`), true);
    assert.equal(await status(), 'allowed');
    await setPermission(browser, id, 'prompt');
    await wait(`return Notification.permission === 'default';`);
  });

  await t.test('rows that need permission say so', async () => {
    for (const name of ['notifyCalls', 'notifyDirect', 'notifyReplies']) {
      const note = await run(`return ${rowText(name)};`);
      assert.equal(note, 'Needs the browser permission', name);
    }
    const text = await run(`return ${rowText('notifyText')};`);
    assert.notEqual(text, 'Needs the browser permission');
    const ring = await run(`return ${rowText('ring')};`);
    assert.notEqual(ring, 'Needs the browser permission');
    await setPermission(browser, id, 'granted');
    await wait(
      `return ${rowText('notifyDirect')} !== 'Needs the browser permission';`,
    );
    await setPermission(browser, id, 'prompt');
    await wait(
      `return ${rowText('notifyDirect')} === 'Needs the browser permission';`,
    );
  });

  await t.test(
    'reconnecting keeps controls and retires old callbacks',
    async () => {
      const behavior = await run(`
      const page = document.createElement('xxii-settings-notifications');
      const settings = { ...app.settings.appearance.settings, ringVolume: 70 };
      page.settings = settings;
      const permissions = navigator.permissions;
      const original = {
        query: permissions.query,
        request: Notification.requestPermission,
        audio: window.AudioContext,
      };
      const retired = new EventTarget();
      const active = new EventTarget();
      let resolveQuery;
      let resolveRequest;
      let rejectSound;
      permissions.query = () => new Promise((resolve) => {
        resolveQuery = resolve;
      });
      Notification.requestPermission = () => new Promise((resolve) => {
        resolveRequest = resolve;
      });
      window.AudioContext = class {
        state = 'closed';
        resume() {
          return new Promise((resolve, reject) => { rejectSound = reject; });
        }
      };
      const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
      let painted = 0;
      const paint = page.refreshPermission.bind(page);
      page.refreshPermission = () => { painted++; paint(); };
      const changes = [];
      page.addEventListener('xxii-notifications-change', (event) => {
        changes.push(event.detail);
      });
      try {
        document.body.append(page);
        const volume = page.querySelector('[data-notify=ringVolume]');
        const sliderRow = volume.closest('.row');
        const preview = sliderRow.querySelector('button');
        const warning = sliderRow.querySelector('.saved');
        page.querySelector('[data-group=permission] button').click();
        preview.click();
        page.remove();
        page.settings = { ...settings, ringVolume: 90 };
        permissions.query = () => Promise.resolve(active);
        document.body.append(page);
        await tick();
        const before = painted;
        resolveQuery(retired);
        resolveRequest('default');
        rejectSound(new Error('Audio unavailable'));
        await tick();
        retired.dispatchEvent(new Event('change'));
        const ignored = painted === before && warning.textContent === '';
        const nextVolume = page.querySelector('[data-notify=ringVolume]');
        const stable = volume === nextVolume;
        const latest = volume.value;
        const initialFill = volume.style.getPropertyValue('--range-fill');
        const rounded = getComputedStyle(volume)
          .getPropertyValue('--range-radius').trim() === '999px';
        const hint = sliderRow.querySelector('.row-note')?.textContent ?? '';
        active.dispatchEvent(new Event('change'));
        const current = painted === before + 1;
        volume.value = '60';
        volume.dispatchEvent(new Event('input', { bubbles: true }));
        const adjustedFill = volume.style.getPropertyValue('--range-fill');
        page.remove();
        active.dispatchEvent(new Event('change'));
        const cleaned = painted === before + 1;
        return {
          ignored, stable, latest, initialFill, adjustedFill, rounded, hint,
          current, cleaned, changes,
        };
      } finally {
        page.remove();
        permissions.query = original.query;
        Notification.requestPermission = original.request;
        window.AudioContext = original.audio;
      }`);
      assert.deepEqual(behavior, {
        ignored: true,
        stable: true,
        latest: '90',
        initialFill: '0.9',
        adjustedFill: '0.6',
        rounded: true,
        hint: '',
        current: true,
        cleaned: true,
        changes: [{ name: 'ringVolume', value: 60 }],
      });
    },
  );

  await t.test('turning a row on and allow ask for permission', async () => {
    const asked = () => run('return window.__spy.asked;');
    const before = await asked();
    await toggle('notifyDirect');
    assert.equal(await asked(), before + 1);
    await toggle('notifyText');
    assert.equal(await asked(), before + 1);
    await run(`${allow}.click(); return true;`);
    assert.equal(await asked(), before + 2);
    await setPermission(browser, id, 'prompt');
  });

  await t.test('toggles persist and survive a reload', async () => {
    const saved = await settingsOf(browser, session);
    assert.equal(saved.notifyDirect, true);
    assert.equal(saved.notifyText, false);
    await toggle('notifyReplies');
    await toggle('callToasts');
    await toggle('ring');
    await toggle('notifyCalls');
    const next = await settingsOf(browser, session);
    assert.equal(next.notifyReplies, true);
    assert.equal(next.callToasts, false);
    assert.equal(next.ring, false);
    assert.equal(next.notifyCalls, false);
    const expected = {
      ring: false,
      notifyCalls: false,
      notifyDirect: true,
      notifyReplies: true,
      notifyText: false,
      callToasts: false,
    };
    await wait(`
      const { items } = await app.api.personal.query({
        target: 'app-settings:main',
      });
      const saved = items[0]?.value;
      return Object.entries(${JSON.stringify(expected)})
        .every(([name, value]) => saved?.[name] === value);
    `);
    await run('globalThis.__xxiiBeforeNotificationReload = true;');
    await browser.request('Page.reload', {}, session);
    await wait(
      `if (globalThis.__xxiiBeforeNotificationReload) return false;
      ${READY}`,
      30000,
    );
    await run(SPY);
    await run(`await app.personalReady;
      await app.personal.refresh('app-settings');
      app.openSettings('notifications'); return true;`);
    await wait(`return document.querySelector(
      '[data-page="notifications"]').offsetHeight > 0;`);
    const checked = await run(
      `return Object.fromEntries([...document.querySelectorAll(
        '[data-page="notifications"] input[type="checkbox"]')]
        .map((input) => [input.dataset.notify, input.checked]));`,
    );
    assert.deepEqual(checked, expected);
    for (const name of Object.keys(checked)) await toggle(name);
    const reset = await settingsOf(browser, session);
    assert.equal(reset.ring, true);
    assert.equal(reset.notifyDirect, false);
  });

  await t.test('test plays one cycle at the volume of the slider', async () => {
    const peak = () =>
      run(`const peaks = window.__spy.peaks;
        window.__spy.peaks = [];
        return Math.max(0, ...peaks);`);
    assert.equal(
      await run(`return Boolean(document.querySelector(
      '[data-page="notifications"] .row-field button'));`),
      true,
    );
    const test = `[...document.querySelectorAll(
      '[data-page="notifications"] button')].find(
      (button) => button.textContent === 'test')`;
    await run(`${test}.click(); return true;`);
    await wait(`return window.__spy.peaks.length > 0;`);
    assert.equal(await peak(), 0.05);
    const slide = (value) =>
      run(`const input = ${switchOf('ringVolume')};
        input.value = '${value}';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        return true;`);
    await slide(100);
    assert.equal((await settingsOf(browser, session)).ringVolume, 100);
    await delay(600);
    await run(`${test}.click(); return true;`);
    await wait(`return window.__spy.peaks.length > 0;`);
    assert.equal(await peak(), 0.1);
    await slide(0);
    await wait(`return app.settings.appearance.settings.ringVolume === 0;`);
    await delay(600);
    const contexts = await run('return window.__spy.contexts;');
    await run(`${test}.click(); return true;`);
    await delay(300);
    assert.equal(await run('return window.__spy.contexts;'), contexts);
    await slide(50);
  });

  await t.test('an incoming call rings at the saved volume', async () => {
    const ring = `app.ring.show({ call: 'c1', chat: 'x', nick: 'kim',
      tab: 't' }); return true;`;
    const stop = `app.ring.stop(); return true;`;
    const settle = () => delay(400);
    const lastPeak = () =>
      run(`const peaks = window.__spy.peaks;
        window.__spy.peaks = [];
        return Math.max(0, ...peaks);`);
    await run(preferences({ ring: true, ringVolume: 50 }));
    await run(`window.__spy.peaks = []; return true;`);
    await run(ring);
    await wait(`return app.ring.context !== null;`);
    await settle();
    assert.equal(await lastPeak(), 0.05);
    await run(stop);
    await run(preferences({ ringVolume: 100 }));
    await run(ring);
    await wait(`return app.ring.context !== null;`);
    await settle();
    assert.equal(await lastPeak(), 0.1);
    await run(stop);
    for (const quiet of [{ ring: false }, { ringVolume: 0 }]) {
      await run(preferences({ ring: true, ringVolume: 50, ...quiet }));
      const before = await run('return window.__spy.contexts;');
      await run(ring);
      await delay(600);
      const shown = await run(`return Boolean(
        document.querySelector('#incoming-call'));`);
      assert.equal(shown, true, JSON.stringify(quiet));
      assert.equal(await run('return app.ring.context;'), null);
      assert.equal(await run('return window.__spy.contexts;'), before);
      await run(stop);
    }
    await run(preferences({ ring: true, ringVolume: 50 }));
  });
});

test(
  'call notifications and toasts follow the settings',
  {
    timeout: 240000,
  },
  async (t) => {
    await startCallServer(t);
    const browser = await launch(t, CALL_FLAGS);
    const peer = await createPeer(t, browser);
    await setPermission(browser, peer.browserContextId, 'granted');
    const session = await peer.open();
    const run = (body) => harness.run(browser, session, body);
    const ring = `app.ring.show({ call: 'c1', chat: 'x', nick: 'kim',
    tab: 'tab' }); return true;`;
    const notes = () =>
      run(`const registration = await navigator.serviceWorker.ready;
      const notes = await registration.getNotifications();
      return notes.map((note) => note.title);`);
    const other = await peer.open();
    await front(browser, other);
    assert.equal(await run('return document.hidden;'), true);
    await run(preferences({ notifyCalls: false }));
    await run(ring);
    await delay(1500);
    assert.equal(
      await run(`return Boolean(document.querySelector('#incoming-call'));`),
      true,
    );
    assert.deepEqual(await notes(), []);
    await run('app.ring.stop(); return true;');
    await run(preferences({ notifyCalls: true }));
    await run(ring);
    await harness.wait(
      browser,
      session,
      `const registration = await navigator.serviceWorker.ready;
    const notes = await registration.getNotifications();
    return notes.some((note) => note.title === 'kim is calling');`,
      10000,
    );
  },
);

test(
  'messages notify through the service worker',
  {
    timeout: 300000,
  },
  async (t) => {
    await startCallServer(t);
    const browser = await launch(t, CALL_FLAGS);
    const ann = await createPeer(t, browser, { nick: 'ann' });
    const bob = await createPeer(t, browser, { nick: 'bob' });
    await setPermission(browser, ann.browserContextId, 'granted');
    const bobTab = await bob.open();
    const annTab = await ann.open();
    const annBack = await ann.open();
    const runIn = (session, body) => harness.run(browser, session, body);
    const waitIn = (session, body, ms = 15000) =>
      harness.wait(browser, session, body, ms);
    const annPeer = await runIn(annTab, 'return app.userId;');
    const bobPeer = await runIn(bobTab, 'return app.userId;');
    assert.notEqual(annPeer, bobPeer);
    const pair = await harness.establishDirect(browser, bobTab, annTab);
    for (const [session, peer] of [
      [annTab, bobPeer],
      [annBack, bobPeer],
      [bobTab, annPeer],
    ]) {
      await waitIn(
        session,
        `return app.directList.get('${pair}')?.state === 'open';`,
      );
      await runIn(
        session,
        `await app.openDirect(${JSON.stringify(peer)});
      return true;`,
      );
    }
    await runIn(
      annTab,
      preferences({
        notifyDirect: true,
        notifyReplies: true,
        notifyText: true,
      }),
    );
    await waitIn(
      annBack,
      'return app.settings.appearance.settings.notifyDirect;',
    );
    await runIn(
      bobTab,
      `app.selectDirect(${JSON.stringify(annPeer)});
    return true;`,
    );

    const awayTab = await ann.away();
    const hide = async () => {
      await browser.request('Page.bringToFront', {}, awayTab);
      for (const session of [annTab, annBack]) {
        await waitIn(session, 'return document.hidden === true;');
      }
    };
    const notesIn = (session) =>
      runIn(
        session,
        `const registration = await navigator.serviceWorker.ready;
      const notes = await registration.getNotifications();
      return notes.map((note) => ({ title: note.title, body: note.body,
        tag: note.tag, data: note.data }));`,
      );
    const send = async (text) => {
      const value = JSON.stringify(text);
      await runIn(
        bobTab,
        `chatComposer.input.value = ${value};
        await app.sendMessage(); return true;`,
      );
      const find = `const replica = app.replicaOf(app.chat);
        return [...replica.keys('message')]
          .find((id) => replica.get(id)?.content === ${value});`;
      await waitIn(bobTab, find);
      return runIn(bobTab, find);
    };
    const arrived = (text) => `return [...app.directs.values()].some((direct) =>
    direct.replica.keys('message').some((id) =>
    direct.replica.get(id).content === ${JSON.stringify(text)}));`;
    const waitNote = (session, title, count = 1) =>
      waitIn(
        session,
        `const registration = await navigator.serviceWorker.ready;
      const notes = await registration.getNotifications();
      return notes.filter((note) => note.title === ${JSON.stringify(title)})
        .length === ${count};`,
      );

    await hide();

    let directRoute;
    await t.test(
      'a direct message notifies once with two hidden tabs',
      async () => {
        const id = await send('hello from bob');
        assert.ok(id);
        await waitIn(
          annTab,
          `const registration = await navigator.serviceWorker.ready;
          const notes = await registration.getNotifications();
          return notes.some((note) => note.tag === 'message:${id}');`,
        );
        await delay(1500);
        const notes = await notesIn(annTab);
        assert.equal(notes.length, 1);
        assert.equal(notes[0].title, 'bob');
        assert.equal(notes[0].body, 'hello from bob');
        assert.equal(notes[0].tag, `message:${id}`);
        assert.equal(notes[0].data.message, id);
        assert.match(notes[0].data.chat, /_/);
        directRoute = notes[0].data;
      },
    );

    await t.test('notifyText off shows New message', async () => {
      await runIn(
        annTab,
        preferences({
          notifyDirect: true,
          notifyReplies: true,
          notifyText: false,
        }),
      );
      await waitIn(
        annBack,
        'return !app.settings.appearance.settings.notifyText;',
      );
      await send('a secret');
      await waitIn(
        annTab,
        `const registration = await navigator.serviceWorker.ready;
      const notes = await registration.getNotifications();
      return notes.some((note) => note.body === 'New message');`,
      );
      const notes = await notesIn(annTab);
      assert.equal(notes.length, 2);
      assert.equal(
        notes.some((note) => note.body.includes('secret')),
        false,
      );
    });

    await t.test('a visible tab of the same peer suppresses it', async () => {
      await front(browser, annTab);
      await waitIn(annTab, 'return document.hidden === false;');
      await waitIn(annBack, 'return document.hidden === true;');
      const id = await send('seen on screen');
      assert.ok(id);
      await waitIn(annTab, arrived('seen on screen'));
      await delay(1500);
      const notes = await notesIn(annTab);
      assert.ok(notes.every((note) => note.data?.message !== id));
      await hide();
    });

    await t.test(
      'notifications off for direct messages stay silent',
      async () => {
        await runIn(
          annTab,
          preferences({
            notifyDirect: false,
            notifyReplies: true,
            notifyText: true,
          }),
        );
        await waitIn(
          annBack,
          'return !app.settings.appearance.settings.notifyDirect;',
        );
        const id = await send('silent one');
        assert.ok(id);
        await waitIn(annTab, arrived('silent one'));
        await delay(1500);
        const notes = await notesIn(annTab);
        assert.ok(notes.every((note) => note.data?.message !== id));
      },
    );

    await t.test('a reply to my message in a group notifies', async () => {
      const general = { entity: 'chat', id: 'general', name: 'general' };
      await Promise.all(
        [annTab, bobTab].map((tab) =>
          selectHostedChannel(browser, tab, general),
        ),
      );
      await front(browser, annTab);
      const question = await runIn(
        annTab,
        `app.selectChat(${GENERAL});
      chatComposer.input.value = 'question for bob';
      await app.sendMessage();
      return app.replica.keys('message').find((id) =>
        app.replica.get(id).content === 'question for bob');`,
      );
      assert.ok(question);
      await runIn(bobTab, `app.selectChat(${GENERAL}); return true;`);
      await waitIn(
        bobTab,
        `return app.replica.get(${JSON.stringify(question)})?.author ===
        ${JSON.stringify(annPeer)};`,
      );
      await hide();
      const previous = new Set((await notesIn(annTab)).map(({ tag }) => tag));
      await runIn(
        bobTab,
        `chatComposer.input.value = 'plain chatter';
      await app.sendMessage(); return true;`,
      );
      const answer = await runIn(
        bobTab,
        `return app.writeMessage(${GENERAL}, 'answer for ann',
        ${JSON.stringify(question)}, []);`,
      );
      await waitNote(annTab, 'bob replied in !general');
      await delay(1500);
      const notes = (await notesIn(annTab)).filter(
        ({ tag }) => !previous.has(tag),
      );
      assert.equal(notes.length, 1);
      const [reply] = notes;
      assert.equal(reply.body, 'answer for ann');
      assert.equal(reply.data.message, answer);
      assert.equal(
        notes.some((note) => note.body === 'plain chatter'),
        false,
      );
    });

    await t.test('a plain hashtag mention notifies its contact', async () => {
      const text = 'Look here #ann';
      await waitIn(
        bobTab,
        `const targets = new Map(JSON.parse(app.mentionTargets('${text}')));
        return targets.get('#ann') === ${JSON.stringify(annPeer)};`,
      );
      const id = await send(text);
      const title = 'bob mentioned you in !general';
      await waitNote(annTab, title);
      const notice = (await notesIn(annTab)).find(
        (note) => note.title === title,
      );
      assert.equal(notice.body, text);
      assert.equal(notice.data.message, id);
    });

    await t.test(
      'opening a notification route reveals the message',
      async () => {
        await front(browser, annTab);
        await runIn(annTab, `app.selectChat(${GENERAL}); return true;`);
        assert.ok(directRoute);
        await runIn(
          annTab,
          `navigator.serviceWorker.dispatchEvent(new MessageEvent('message', {
        data: { type: 'xxii:open', chat: ${JSON.stringify(directRoute.chat)},
          message: ${JSON.stringify(directRoute.message)} } }));
      return true;`,
        );
        await waitIn(
          annTab,
          `return app.chat === ${JSON.stringify(directRoute.chat)} &&
          app.linked === '';`,
        );
      },
    );
  },
);

test(
  'join and leave toasts follow the setting',
  {
    timeout: 240000,
  },
  async (t) => {
    await startCallServer(t);
    const browser = await launch(t, CALL_FLAGS);
    const waitFront = async (session, body, ms = 20000) => {
      const deadline = Date.now() + ms;
      while (Date.now() < deadline) {
        await front(browser, session);
        const ready = await harness
          .run(browser, session, body)
          .catch(() => false);
        if (ready) return;
        await delay(100);
      }
      throw new Error(`Browser condition timed out: ${body}`);
    };
    const enter = async (nick, token) => {
      const peer = await createPeer(t, browser);
      const session = await peer.open();
      const run = (body) => harness.run(browser, session, body);
      await run(`const input = document.querySelector('#username-input');
      input.value = ${JSON.stringify(nick)};
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return true;`);
      const options = token ? `, { token: ${JSON.stringify(token)} }` : '';
      const started = await run(
        `app.selectChat(${GENERAL});
      await app.startCall(${GENERAL}${options});
      return app.callToken;`,
      );
      await front(browser, session);
      await run(JOIN);
      await waitFront(session, JOINED);
      return { session, run, token: started };
    };
    const host = await enter('alex');
    const toast = (name, isShown) => `const toast = document.querySelector(
    '#call-toast');
    const live = document.querySelector('#call-announcements');
    const said = live.textContent.includes('${name} joined');
    if (!said) throw new Error('not announced');
    if (${isShown}) {
      return !toast.hidden && toast.textContent.includes('${name} joined');
    }
    return toast.hidden;`;
    await host.run(preferences({ callToasts: false }));
    await enter('kim', host.token);
    await waitFront(host.session, toast('kim', false));
    await host.run(preferences({ callToasts: true }));
    await enter('sam', host.token);
    await waitFront(host.session, toast('sam', true));
  },
);
