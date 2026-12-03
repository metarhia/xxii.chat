'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const harness = require('./harness.js');
const kit = require('./fixtures/multi-device/pairing-kit.js');

const { ORIGIN, launch, startCallServer } = harness;
const { PEERS, READY, DIALOG, click } = kit;
const { approve, isUser, isUpstream, userOf } = kit;

const PERSONAL_READY = `const state = await app.api.personal.state();
  return state.state === 'ready' && state.keys.keys > 0;`;

const SHARED = 'return app.personal.mode() === "replica";';
const PREFERENCES = `const { preferences } = await import('/preferences.js');`;

const STORE = `const store = await import('/collections-store.js');`;

const link = async (admin, b, before) => {
  await admin.wait(READY, 60000);
  await admin.wait(PERSONAL_READY, 60000);
  await admin.run(`app.openPairing('link'); return true;`);
  await admin.run(click('[data-act="invite-link"]'));
  await admin.wait(`return ${DIALOG}.querySelector('[data-p="link"]')
    ?.value.includes('#pair=');`);
  const text = await admin.run(
    `return ${DIALOG}.querySelector('[data-p="link"]').value;`,
  );
  const joiner = await b.open(text);
  await joiner.wait(READY, 60000);
  await joiner.wait(`return ${DIALOG}?.isOpen === true;`);
  await joiner.run(`
    ${DIALOG}.querySelector('input[value="replace"]').click();
    return true;`);
  await joiner.run(click('[data-act="join"]'));
  await approve(joiner, admin);
  await approve(admin, joiner);
  const { userId } = before;
  await joiner.wait(isUser(userId), 60000);
  await joiner.wait(isUpstream(userId), 60000);
  await admin.wait(
    `return (await app.api.identity.membership()).devices.length === 2;`,
  );
  return { admin, joiner };
};

const writeDraft = (side, text) =>
  side.run(`app.composerView.input.value = ${JSON.stringify(text)};
    app.saveDraft();
    app.sync.flushAll();
    return true;`);

const draftIs = (text) =>
  `return app.drafts.get('general') === ${JSON.stringify(text)};`;

const meshState = `const state = await app.api.personal.state();
  const links = [...app.mesh.links.values()].map((link) => ({
    role: link.role,
    connected: link.connected,
    authenticated: Boolean(link.principal),
    sameAccount: link.principal?.userId === app.userId,
  }));
  return JSON.stringify({ leader: app.mesh.isLeader, links,
    personal: state.state, keys: state.keys?.keys, queued: state.queued });`;

test(
  'personal state moves between two paired installations',
  { timeout: 800000 },
  async (t) => {
    await startCallServer(t);
    const browser = await launch(t, []);
    const a = await kit.installation(t, browser, PEERS[0]);
    const b = await kit.installation(t, browser, PEERS[1]);
    const probe = await a.open(`${ORIGIN}/`);
    await probe.wait(READY, 60000);
    const before = await userOf(probe);
    const { admin, joiner } = await link(probe, b, before);
    try {
      await joiner.wait(PERSONAL_READY, 90000);
    } catch (error) {
      const sides = await Promise.allSettled(
        [admin, joiner].map((side) => side.run(meshState)),
      );
      error.message += '\nLinked installations: ' + JSON.stringify(sides);
      throw error;
    }
    for (const side of [admin, joiner]) {
      try {
        await side.wait(SHARED, 60000);
      } catch (error) {
        error.message += await side.run(`return JSON.stringify({
          state: await app.api.personal.state(),
          mode: app.personal.mode(),
          enabled: app.personal.enabled() });`);
        throw error;
      }
    }
    const second = await userOf(joiner);

    await t.test(
      'hidden, saved, blocked, preference and draft sync',
      async () => {
        await admin.run(`${STORE}
        ${PREFERENCES}
        app.hidden.hide('chats', 'secret-room');
        store.writeSaved('general/m1', {
          chat: 'general', id: 'm1', nick: 'ann', text: 'remember this' });
        store.setBlocked('p-blocked', true);
        app.settings.appearance.set('textSize', 'xl');
        preferences.setItem('xxii:devices', '{"mic":"capture-a"}');
        return true;`);
        await writeDraft(admin, 'draft one');
        await joiner.wait(
          `${STORE}
        return app.hidden.has('chats', 'secret-room') &&
          store.readSaved().has('general/m1') &&
          store.isBlocked('p-blocked') &&
          document.documentElement.dataset.text === 'xl' &&
          app.drafts.get('general') === 'draft one';`,
          60000,
        );
        const saved = await joiner.run(`${STORE}
        return store.readSaved().get('general/m1').text;`);
        assert.equal(saved, 'remember this');
        const stored = await joiner.run(
          `${PREFERENCES} return preferences.getItem('xxii:devices');`,
        );
        assert.equal(stored, null);
        const original = await admin.run(
          `${PREFERENCES} return preferences.getItem('xxii:devices');`,
        );
        assert.equal(original, '{"mic":"capture-a"}');
      },
    );

    await t.test('sidebar pins sync between enrolled devices', async () => {
      const pinned = (on) =>
        `return app.sidebarPins.has('chat:general') === ${on};`;
      const setPin = (on) => `await app.setSidebarPin({ kind: 'chat',
        id: 'general' }, ${on}); return true;`;
      await admin.run(setPin(true));
      await admin.wait(pinned(true));
      await joiner.wait(pinned(true));
      await joiner.run(setPin(false));
      await joiner.wait(pinned(false));
      await admin.wait(pinned(false));
    });

    await t.test(
      'concurrent draft edits show a conflict to resolve',
      async () => {
        const crafted = await joiner.run(`return app.api.personal.mutate({
        entity: 'drafts', target: 'drafts:general',
        fields: { 'd-${second.deviceId}': {
          v: 9, at: Date.now() + 5000, text: 'draft from b', mentions: [],
          reply: '', files: [], seen: {}, cleared: false } } });`);
        assert.equal(crafted.state, 'committed');
        for (const side of [admin, joiner]) {
          await side.wait(`return app.sync.conflicts().length === 1;`, 60000);
        }
        const texts = await admin.run(`return app.sync.conflicts()[0].versions
        .map((one) => one.text).sort();`);
        assert.deepEqual(texts, ['draft from b', 'draft one']);
        await joiner.run(`app.openSettings('devices'); return true;`);
        await joiner.wait(
          `return Boolean(document.querySelector(
        '[data-part="draft-conflicts"]'));`,
          30000,
        );
        const index = await joiner.run(`return app.sync.conflicts()[0].versions
        .findIndex((one) => one.text === 'draft one');`);
        const use = `[data-act="draft-use"][data-index="${index}"]`;
        await joiner.run(`document.querySelector(
          '[data-part="draft-conflicts"] ${use}').click(); return true;`);
        for (const side of [admin, joiner]) {
          await side.wait(`return app.sync.conflicts().length === 0;`, 60000);
          await side.wait(draftIs('draft one'), 60000);
        }
      },
    );

    await t.test('device reset preserves shared preferences', async () => {
      await joiner.run(`return app.resetSettings();`);
      const kept = await joiner.run(`return [
        app.settings.appearance.settings.textSize,
        (await app.api.personal.query({ target: 'app-settings:main' }))
          .items[0].value.textSize].join();`);
      assert.equal(kept, 'xl,xl');
    });

    await t.test(
      'lightweight keeps portable synchronization active',
      async () => {
        await joiner.run(`app.openSettings('devices'); return true;`);
        const input = '[data-act="profile"][value="lightweight"]';
        await joiner.wait(
          `return Boolean(document.querySelector('${input}'));`,
        );
        const permissions = `const view = await app.api.identity.membership();
        const id = '${second.deviceId}';
        const other = view.devices.find((d) => d.deviceId === id);
        return other.perms;`;
        const before = await joiner.run(permissions);
        await joiner.run(
          `document.querySelector('${input}').click(); return true;`,
        );
        await joiner.wait(`return (await app.api.protectedfiles.settings())
        .profile === 'lightweight';`);
        assert.deepEqual(await joiner.run(permissions), before);
        assert.equal(
          await joiner.run(`return Boolean(document.querySelector(
        '[data-act="policy"]'));`),
          false,
        );
        await writeDraft(admin, 'after profile change');
        await joiner.wait(draftIs('after profile change'), 60000);
      },
    );
  },
);

test(
  'explicit merge keeps destination edits and account boundaries',
  { timeout: 240000 },
  async (t) => {
    await startCallServer(t);
    const browser = await launch(t, []);
    const a = await kit.installation(t, browser, PEERS[0]);
    const b = await kit.installation(t, browser, PEERS[1]);
    const admin = await a.open(`${ORIGIN}/`);
    const joiner = await b.open(`${ORIGIN}/`);
    for (const side of [admin, joiner]) {
      await side.wait(READY, 60000);
      await side.wait(PERSONAL_READY, 60000);
      await side.wait(SHARED, 60000);
    }
    const before = await userOf(joiner);
    const destination = await userOf(admin);
    assert.notEqual(before.userId, destination.userId);

    const note = 'note-74e30a6b-1942-41bb-9861-587eb680dec8';
    const saved = (wanted) => `${STORE}
      return (store.readSaved().get('${note}')?.text ?? null) ===
        ${JSON.stringify(wanted)};`;
    await admin.run(`app.settings.appearance.set('textSize', 'xl');
      return true;`);
    await writeDraft(admin, 'destination draft');
    await joiner.run(`${STORE}
      const { preferencesFor } = await import('/preferences.js');
      window.sourcePreferences = preferencesFor('${before.userId}');
      sourcePreferences.setItem('xxii:ice', '{"username":"source-only"}');
      app.settings.appearance.set('theme', 'light');
      app.settings.appearance.set('textSize', 's');
      return store.writeSaved('${note}', { text: 'source note' });`);
    await writeDraft(joiner, 'source draft');
    await joiner.wait(saved('source note'));
    await joiner.wait(`const { binding } = await app.api.localprefs.state();
      const { items } = await app.api.localprefs.privatePage({ binding });
      return items.some(([key, value]) =>
        key === 'xxii:ice' && value.includes('source-only'));`);
    assert.equal(await admin.run(saved(null)), true);

    await admin.run(`app.openPairing('link'); return true;`);
    await admin.run(click('[data-act="invite-link"]'));
    const findLink = `${DIALOG}.querySelector('[data-p="link"]')?.value`;
    await admin.wait(`return ${findLink}?.includes('#pair=');`);
    const invite = await admin.run(`return ${findLink};`);
    await joiner.run(`app.openPairing('join', ${JSON.stringify(invite)});
      return true;`);
    const merge = 'input[value="merge"]';
    await joiner.wait(`return ${DIALOG}.querySelector('${merge}')
      ?.disabled === false;`);
    await joiner.run(click(merge));
    await joiner.run(click('[data-act="join"]'));
    await joiner.wait(
      `return ${DIALOG}.querySelector('[data-p="impact"]')
      ?.textContent.includes('saved note');`,
      60000,
    );
    assert.equal((await userOf(joiner)).userId, before.userId);
    assert.equal(await admin.run(saved(null)), true);
    await approve(joiner, admin);
    await approve(admin, joiner);

    await joiner.wait(isUser(destination.userId), 60000);
    await joiner.wait(isUpstream(destination.userId), 60000);
    assert.equal((await userOf(joiner)).enrolled.policy, 'merge');
    try {
      await joiner.wait(
        `return (await app.api.link.mergeStatus()).state === 'complete';`,
        60000,
      );
    } catch (error) {
      const checks = [
        admin.run(meshState),
        joiner.run(meshState),
        joiner.run(`return app.api.link.mergeStatus();`),
      ];
      const results = await Promise.allSettled(checks);
      error.message += '\nMerge state: ' + JSON.stringify(results);
      throw error;
    }
    for (const side of [admin, joiner]) {
      await side.wait(saved('source note'), 60000);
      await side.wait(draftIs('destination draft'), 60000);
      await side.wait(
        `return document.documentElement.dataset.theme === 'light'
        && document.documentElement.dataset.text === 'xl';`,
        60000,
      );
    }
    assert.deepEqual(
      await joiner.run(`
        const { preferencesFor } = await import('/preferences.js');
        return [sourcePreferences.getItem('xxii:ice'),
          preferencesFor(app.userId).getItem('xxii:ice')];`),
      [null, null],
    );
  },
);
