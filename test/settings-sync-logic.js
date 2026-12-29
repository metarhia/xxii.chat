'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createStorage } = require('./fakes.js');
const fx = require('./fixtures/multi-device/personal-state-fixture.js');

const STATIC = '../application/static/';

const createWindow = (storage) => {
  const root = { dataset: {} };
  return {
    localStorage: storage,
    document: { documentElement: root, querySelector: () => null },
    addEventListener: () => {},
    root,
  };
};

const createFacade = async (storage) => {
  const { createPersonalHub } = await import(`${STATIC}personal-hub.js`);
  return createPersonalHub({ storage });
};

test('theme and text size follow other devices', async () => {
  const { Appearance } = await import(`${STATIC}appearance.js`);
  const lib = await fx.load();
  const storage = createStorage({
    'xxii:settings': JSON.stringify({ theme: 'light', ring: false }),
  });
  const win = createWindow(storage);
  const hub = await createFacade(storage);
  const appearance = new Appearance(win, hub, storage);
  assert.equal(appearance.settings.theme, 'light');
  assert.equal(appearance.set('density', 'compact'), true);
  const saved = () => JSON.parse(storage.getItem('xxii:settings'));
  assert.equal(saved().density, 'compact');
  const unit = fx.createUnit(lib);
  unit.device.replica.assign('app-settings', 'app-settings:main', {
    theme: 'light',
    density: 'compact',
    ring: false,
  });
  await hub.bind(unit);
  await hub.refresh('app-settings');
  const keys = [...unit.device.replica.keys('app-settings')];
  assert.deepEqual(keys, ['app-settings:main']);
  assert.equal(appearance.settings.ring, false);
  assert.equal(appearance.set('textSize', 'xl'), true);
  assert.equal(win.root.dataset.text, 'xl');
  assert.equal(saved().textSize, 'm');
  await fx.settle();
  assert.equal(unit.device.replica.get('app-settings:main').textSize, 'xl');
  unit.device.replica.assign('app-settings', 'app-settings:main', {
    theme: 'dark',
  });
  unit.events.emit('personal/changed', {
    entities: ['app-settings'],
    targets: ['app-settings:main'],
  });
  await fx.settle();
  await fx.settle();
  assert.equal(appearance.settings.theme, 'dark');
  assert.equal(win.root.dataset.theme, 'dark');
  assert.equal(saved().theme, 'light');
  assert.equal(saved().textSize, 'm');
  hub.dispose();
});

test('a write of another setting keeps the language', async () => {
  const { Appearance } = await import(`${STATIC}appearance.js`);
  const { settingsOps } = await import(`${STATIC}personal-merge.js`);
  const lib = await fx.load();
  const storage = createStorage({});
  const win = createWindow(storage);
  const hub = await createFacade(storage);
  const appearance = new Appearance(win, hub, storage);
  const unit = fx.createUnit(lib);
  unit.device.replica.assign('app-settings', 'app-settings:main', {
    language: 'ar',
  });
  await hub.bind(unit);
  await hub.refresh('app-settings');
  assert.equal(appearance.settings.language, 'ar');
  assert.equal(storage.getItem('xxii:language'), 'ar');
  const [op] = settingsOps('app-settings', { theme: 'light' });
  assert.equal(Object.hasOwn(op.fields, 'language'), false);
  assert.equal(appearance.set('theme', 'light'), true);
  await fx.settle();
  const saved = unit.device.replica.get('app-settings:main');
  assert.equal(saved.theme, 'light');
  assert.equal(saved.language, 'ar');
});

test('a stale language copy follows the account', async () => {
  const { Appearance } = await import(`${STATIC}appearance.js`);
  const lib = await fx.load();
  const storage = createStorage({ 'xxii:language': 'ar' });
  const hub = await createFacade(storage);
  const appearance = new Appearance(createWindow(storage), hub, storage);
  const unit = fx.createUnit(lib);
  await hub.bind(unit);
  await hub.refresh('app-settings');
  assert.equal(appearance.settings.language, 'system');
  assert.equal(storage.getItem('xxii:language'), 'system');
  hub.dispose();
});

test('the language copy stays while the account is not readable', async () => {
  const { Appearance } = await import(`${STATIC}appearance.js`);
  const lib = await fx.load();
  const storage = createStorage({});
  const hub = await createFacade(storage);
  const appearance = new Appearance(createWindow(storage), hub, storage);
  const unit = fx.createUnit(lib);
  unit.device.replica.assign('app-settings', 'app-settings:main', {
    language: 'ar',
  });
  await hub.bind(unit);
  await hub.refresh('app-settings');
  assert.equal(storage.getItem('xxii:language'), 'ar');
  unit.events.emit('personal/state', { state: 'reading' });
  await fx.settle();
  assert.equal(appearance.settings.language, 'system');
  assert.equal(storage.getItem('xxii:language'), 'ar');
  hub.dispose();
});

test('a language is applied after the account has it', async () => {
  const { Appearance } = await import(`${STATIC}appearance.js`);
  const lib = await fx.load();
  const storage = createStorage({});
  const hub = await createFacade(storage);
  const appearance = new Appearance(createWindow(storage), hub, storage);
  const unit = fx.createUnit(lib);
  const { query } = unit;
  const gate = Promise.withResolvers();
  const asked = Promise.withResolvers();
  unit.query = async (args) => {
    if (args.entity === 'contacts') {
      asked.resolve();
      await gate.promise;
    }
    return query(args);
  };
  await hub.bind(unit);
  await hub.refresh('app-settings');
  hub.read('contacts');
  await asked.promise;
  assert.equal(appearance.set('language', 'de'), true);
  const saved = () =>
    unit.device.replica.get('app-settings:main')?.language ?? '';
  const saving = appearance.saveLanguage().then((isSaved) => {
    assert.equal(saved(), 'de');
    return isSaved;
  });
  await fx.settle();
  assert.equal(saved(), '');
  gate.resolve();
  assert.equal(await saving, true);
  assert.equal(storage.getItem('xxii:language'), 'de');
  hub.dispose();
});

test('a language that is not stored is not applied', async () => {
  const { Appearance } = await import(`${STATIC}appearance.js`);
  const storage = createStorage({ 'xxii:language': 'ru' });
  const appearance = new Appearance(createWindow(storage), null, storage);
  assert.equal(appearance.set('language', 'de'), true);
  assert.equal(await appearance.saveLanguage(), true);
  assert.equal(storage.getItem('xxii:language'), 'de');
  const write = storage.setItem;
  storage.setItem = async (key, value) => {
    if (key !== 'xxii:language') write(key, value);
  };
  assert.equal(appearance.set('language', 'fr'), true);
  await assert.rejects(appearance.saveLanguage(), /not saved/);
  assert.equal(storage.getItem('xxii:language'), 'de');
  storage.setItem = async (key, value) => {
    write(key, value);
    if (key === 'xxii:language') appearance.set('language', 'it');
  };
  assert.equal(await appearance.saveLanguage(), false);
  assert.equal(appearance.settings.language, 'it');
});

test('a refused write leaves the language and its copy', async () => {
  const { Appearance } = await import(`${STATIC}appearance.js`);
  const lib = await fx.load();
  const storage = createStorage({ 'xxii:language': 'ru' });
  const hub = await createFacade(storage);
  const appearance = new Appearance(createWindow(storage), hub, storage);
  const unit = fx.createUnit(lib);
  unit.device.replica.assign('app-settings', 'app-settings:main', {
    language: 'ru',
  });
  unit.view = { ...unit.view, state: 'reading' };
  await hub.bind(unit);
  assert.equal(appearance.set('language', 'de'), false);
  assert.equal(appearance.settings.language, 'system');
  assert.equal(appearance.storedLanguage, 'ru');
  hub.dispose();
});

test('the shown language is compared with the stored choice', async (t) => {
  const { Appearance } = await import(`${STATIC}appearance.js`);
  const locale = await import(`${STATIC}locale.js`);
  t.after(() => locale.setLanguage('en'));
  const storage = createStorage({});
  const win = createWindow(storage);
  win.navigator = { languages: ['en-US', 'de'] };
  const appearance = new Appearance(win, null, storage);
  assert.equal(appearance.storedLanguage, 'system');
  assert.equal(appearance.isLanguageShown, true);
  win.navigator = { languages: ['en-GB', 'en'] };
  assert.equal(appearance.isLanguageShown, true);
  win.navigator = { languages: ['de-AT', 'en'] };
  assert.equal(appearance.isLanguageShown, false);
  await locale.loadLanguage('de');
  assert.equal(appearance.isLanguageShown, true);
  storage.setItem('xxii:language', 'en');
  assert.equal(appearance.storedLanguage, 'en');
  assert.equal(appearance.isLanguageShown, false);
});

test('call settings sync without hardware or retired fields', async () => {
  const calls = await import(`${STATIC}call-settings.js`);
  const lib = await fx.load();
  const storage = createStorage({
    'xxii:call-settings': JSON.stringify({
      mirror: false,
      recordingTarget: 'folder',
      recordingSegment: 15,
    }),
    'xxii:devices': '{"mic":"local-mic"}',
  });
  const hub = await createFacade(storage);
  hub.register('call-settings', calls.backendOf(storage));
  const unit = fx.createUnit(lib);
  unit.device.replica.assign('call-settings', 'call-settings:main', {
    mirror: false,
  });
  await hub.bind(unit);
  const value = unit.device.replica.get('call-settings:main');
  assert.equal(value.mirror, false);
  assert.equal(value.recordingTarget, undefined);
  unit.device.replica.assign('call-settings', 'call-settings:main', {
    noise: 'strong',
  });
  const view = await hub
    .refresh('call-settings')
    .then(() => hub.read('call-settings'));
  const merged = calls.validateSettings(view);
  assert.equal(merged.noise, 'strong');
  assert.equal(merged.mirror, false);
  assert.equal(merged.recordingTarget, undefined);
  assert.equal(merged.recordingSegment, undefined);
  assert.equal(storage.getItem('xxii:devices'), '{"mic":"local-mic"}');
  hub.dispose();
});

test('participant volumes follow the contact across devices', async () => {
  const volumes = await import(`${STATIC}call-volume.js`);
  const lib = await fx.load();
  const storage = createStorage({ 'xxii:call-volume:p-old': '150' });
  storage.length = 1;
  storage.key = (index) => [...storage.map.keys()][index];
  const hub = await createFacade(storage);
  hub.register('contact-volume', volumes.volumeBackend(storage));
  const notes = [];
  const volume = new volumes.ParticipantVolume(
    (text) => notes.push(text),
    storage,
    hub,
  );
  assert.equal(volume.get('unknown'), 100);
  assert.equal(volume.get('p-old'), 150);
  const unit = fx.createUnit(lib);
  unit.device.replica.assign('contact-volume', 'contact-volume:p-old', {
    value: 150,
  });
  await hub.bind(unit);
  await hub.refresh('contact-volume');
  assert.equal(unit.device.replica.get('contact-volume:p-old').value, 150);
  assert.equal(volume.get('p-old'), 150);
  assert.equal(volume.set('p-new', 80), 80);
  assert.equal(volume.get('p-new'), 80);
  await fx.settle();
  assert.equal(unit.device.replica.get('contact-volume:p-new').value, 80);
  assert.equal(storage.getItem('xxii:call-volume:p-new'), null);
  unit.device.replica.assign('contact-volume', 'contact-volume:p-new', {
    value: 120,
  });
  unit.events.emit('personal/changed', {
    entities: ['contact-volume'],
    targets: ['contact-volume:p-new'],
  });
  await fx.settle();
  await fx.settle();
  assert.equal(volume.get('p-new'), 120);
  volume.stop();
  assert.equal(hub.personal.listenerCount(), 0);
  assert.deepEqual(notes, []);
  hub.dispose();
});

const resetsOf = () => import(`${STATIC}settings-reset.js`);

test('device reset preserves shared preferences', async () => {
  const { Appearance } = await import(`${STATIC}appearance.js`);
  const { resetSettings, resetPersonal } = await resetsOf();
  const lib = await fx.load();
  const storage = createStorage();
  storage.length = 0;
  const win = createWindow(storage);
  const hub = await createFacade(storage);
  const appearance = new Appearance(win, hub, storage);
  const unit = fx.createUnit(lib);
  await hub.bind(unit);
  unit.device.replica.assign('app-settings', 'app-settings:main', {
    theme: 'light',
    ring: false,
  });
  unit.events.emit('personal/changed', { entities: ['app-settings'] });
  await fx.settle();
  await fx.settle();
  assert.equal(appearance.settings.theme, 'light');
  await resetSettings({
    length: 0,
    key: () => null,
    removeItem: (key) => storage.map.delete(key),
  });
  await resetPersonal(hub, 'device');
  await fx.settle();
  assert.equal(appearance.settings.theme, 'light');
  assert.equal(unit.device.replica.get('app-settings:main').theme, 'light');
  assert.equal(appearance.set('theme', 'light'), true);
  await fx.settle();
  await fx.settle();
  assert.equal(appearance.settings.theme, 'light');
  assert.equal(unit.device.replica.get('app-settings:main').theme, 'light');
  assert.equal(appearance.set('theme', 'system'), true);
  await fx.settle();
  assert.equal(unit.device.replica.get('app-settings:main').theme, 'system');
  hub.dispose();
});

test('a shared reset needs worker approval to write defaults', async () => {
  const { Appearance } = await import(`${STATIC}appearance.js`);
  const { resetPersonal } = await resetsOf();
  const lib = await fx.load();
  const storage = createStorage({
    'xxii:settings': JSON.stringify({ theme: 'light', density: 'compact' }),
  });
  const hub = await createFacade(storage);
  const appearance = new Appearance(createWindow(storage), hub, storage);
  const unit = fx.createUnit(lib);
  unit.device.replica.assign('app-settings', 'app-settings:main', {
    theme: 'light',
    density: 'compact',
  });
  const calls = 'call-settings:main';
  unit.device.replica.assign('call-settings', calls, { mirror: false });
  await hub.bind(unit);
  await hub.refresh('app-settings');
  assert.equal(unit.device.replica.get('app-settings:main').theme, 'light');
  const mutate = unit.mutate;
  const denied = Object.assign(new Error('Denied'), {
    code: 'personal/denied',
  });
  unit.mutate = (args) => {
    const changes = args.batch ?? [args];
    if (changes.some((op) => op.entity === 'app-settings')) throw denied;
    return mutate(args);
  };
  await assert.rejects(resetPersonal(hub, 'all'), { code: 'personal/denied' });
  assert.equal(unit.device.replica.get('app-settings:main').theme, 'light');
  assert.equal(unit.device.replica.get(calls).mirror, false);
  unit.mutate = mutate;
  await resetPersonal(hub, 'all');
  await fx.settle();
  const value = unit.device.replica.get('app-settings:main');
  assert.equal(value.theme, 'dark');
  assert.equal(value.density, 'comfortable');
  assert.equal(unit.device.replica.get(calls).mirror, true);
  assert.equal(appearance.settings.theme, 'dark');
  assert.equal(JSON.parse(storage.getItem('xxii:settings')).density, 'compact');
  await resetPersonal(null, 'all');
  hub.dispose();
});
