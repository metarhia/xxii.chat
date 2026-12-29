'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../application/static/locale.js');

test('language tags match by language and script', async () => {
  const { matchLanguage, bestLanguage } = await load();
  assert.equal(matchLanguage('en-US'), 'en');
  assert.equal(matchLanguage('ru'), 'ru');
  assert.equal(matchLanguage('iw'), 'he');
  assert.equal(matchLanguage('in'), 'id');
  assert.equal(matchLanguage('zh-Hans'), 'zh-Hans');
  assert.equal(matchLanguage('zh-CN'), 'zh-Hans');
  assert.equal(matchLanguage('zh'), 'zh-Hans');
  assert.equal(matchLanguage('zh-Hant'), '');
  assert.equal(matchLanguage('zh-TW'), '');
  assert.equal(matchLanguage('zh-HK'), '');
  assert.equal(matchLanguage('zh-Hans-TW'), 'zh-Hans');
  assert.equal(matchLanguage('zh-Hant-CN'), '');
  assert.equal(matchLanguage('pt-BR'), 'pt');
  assert.equal(matchLanguage('es-MX'), 'es');
  assert.equal(matchLanguage('nope'), '');
  assert.equal(bestLanguage(['zh-TW', 'zh-HK', 'ja']), 'ja');
  assert.equal(bestLanguage(['zh-TW', 'en-GB']), 'en');
  assert.equal(bestLanguage(['zh-TW']), 'en');
  assert.equal(bestLanguage(['zh-TW', 'zh', 'en-US', 'en']), 'en');
  assert.equal(bestLanguage(['zh-HK', 'zh', 'ja']), 'ja');
  assert.equal(bestLanguage(['zh-Hant', 'zh']), 'en');
  assert.equal(bestLanguage(['zh-TW', 'zh-CN', 'zh']), 'zh-Hans');
  assert.equal(bestLanguage(['zh', 'zh-TW']), 'zh-Hans');
  assert.equal(bestLanguage(['zh-CN', 'zh']), 'zh-Hans');
  assert.equal(bestLanguage([]), 'en');
});

test('right to left languages report rtl', async () => {
  const { directionOf } = await load();
  assert.equal(directionOf('ar'), 'rtl');
  assert.equal(directionOf('he'), 'rtl');
  assert.equal(directionOf('fa'), 'rtl');
  assert.equal(directionOf('en'), 'ltr');
});

test('t interpolates, isolates values and falls back to English', async () => {
  const locale = await load();
  locale.setCatalogue('ru', {
    'time.today': 'Сегодня',
    'hello.person': 'Здравствуйте, {name}',
    'count.messages': {
      one: '{count} сообщение',
      few: '{count} сообщения',
      many: '{count} сообщений',
      other: '{count} сообщения',
    },
  });
  locale.setLanguage('en');
  assert.equal(locale.t('time.today'), 'Today');
  locale.setLanguage('ru');
  assert.equal(locale.t('time.today'), 'Сегодня');
  assert.equal(locale.t('time.yesterday'), 'Yesterday');
  const hello = locale.t('hello.person', { name: 'Alex' });
  assert.equal(hello, 'Здравствуйте, \u2068Alex\u2069');
  const stored = locale.plain('hello.person', { name: 'Alex' });
  assert.equal(stored, 'Здравствуйте, Alex');
  assert.equal(
    locale.t('count.messages', { count: 1 }),
    '\u20681\u2069 сообщение',
  );
  assert.equal(
    locale.t('count.messages', { count: 3 }),
    '\u20683\u2069 сообщения',
  );
  assert.equal(
    locale.t('count.messages', { count: 5 }),
    '\u20685\u2069 сообщений',
  );
  locale.setLanguage('en');
});

test('a text with two numbers takes the form of its count', async () => {
  const locale = await load();
  const russian = (await import('../application/static/locale-ru.js')).default;
  locale.setCatalogue('ru', russian);
  locale.setLanguage('ru');
  const waiting = (count, people) =>
    locale.plain('call.people.menu.waiting', { count, people });
  assert.equal(waiting(1, 3), 'Люди · 3 · 1 ждёт');
  assert.equal(waiting(3, 1), 'Люди · 1 · 3 ждут');
  locale.setLanguage('en');
});

test('missing keys return the key', async () => {
  const { t, setLanguage } = await load();
  setLanguage('en');
  assert.equal(t('no.such.key'), 'no.such.key');
});

test('keys built from a state are in the catalogue', async () => {
  const english = (await import('../application/static/locale-en.js')).default;
  const families = {
    'shell.switcher.kind': ['chat', 'command', 'contact', 'feed', 'group'],
    'call.link': ['connected', 'connecting', 'reconnecting'],
    'call.stats.mirror': ['off', 'failed', 'processor', 'canvas'],
    'stream.limited': ['bandwidth', 'cpu'],
  };
  for (const [prefix, states] of Object.entries(families)) {
    for (const state of states) {
      assert.equal(typeof english[`${prefix}.${state}`], 'string', state);
    }
  }
});

test('dates, sizes and plurals follow the active language', async () => {
  const locale = await load();
  locale.setLanguage('en');
  const stamp = new Date(2026, 11, 22, 14, 30).getTime();
  assert.equal(locale.dayLabel(Date.now()), 'Today');
  assert.match(locale.timeOf(stamp), /02:30|14:30/);
  assert.match(locale.formatSize(1536), /^\(.+\)$/);
  assert.equal(locale.shortDateOf(stamp), 'Dec 22');
  assert.equal(locale.shortDateOf(stamp, true), 'Dec 22, 2026');
  assert.equal(locale.formatDecimal(1.25, 1), '1.3');
  assert.equal(locale.formatDecimal(1023.4, 0), '1023');
  await locale.loadLanguage('de');
  assert.equal(locale.shortDateOf(stamp), '22. Dez.');
  assert.equal(locale.shortDateOf(stamp, true), '22. Dez. 2026');
  assert.equal(locale.formatDecimal(1.25, 1), '1,3');
  locale.setLanguage('en');
});

test('yesterday follows the local calendar across clock changes', async (t) => {
  const { dayLabel } = await load();
  const zone = process.env.TZ;
  t.after(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });
  process.env.TZ = 'Europe/Kyiv';
  let now = new Date(2026, 2, 30, 0, 30).getTime();
  t.mock.method(Date, 'now', () => now);
  assert.equal(dayLabel(new Date(2026, 2, 29, 12)), 'Yesterday');
  assert.notEqual(dayLabel(new Date(2026, 2, 28, 12)), 'Yesterday');
  now = new Date(2026, 9, 25, 23, 30).getTime();
  assert.equal(dayLabel(new Date(2026, 9, 24, 12)), 'Yesterday');
  assert.equal(dayLabel(new Date(2026, 9, 25, 0, 30)), 'Today');
});

test('a time that is not valid gives an empty text', async () => {
  const locale = await load();
  locale.setLanguage('en');
  const latest = 8.64e15;
  const broken = [NaN, Infinity, latest + 1, Number.MAX_SAFE_INTEGER, 'abc'];
  const names = ['timeOf', 'dateOf', 'dayOf', 'dayLabel', 'shortDateOf'];
  for (const name of names) {
    for (const value of [...broken, undefined]) {
      assert.equal(locale[name](value), '', `${name} ${value}`);
    }
    assert.notEqual(locale[name](latest), '', name);
  }
});

test('the list to watch later has a name in every language', async () => {
  const locale = await load();
  for (const tag of locale.LANGUAGES) {
    if (tag === 'en') continue;
    const file = `../application/static/locale-${tag}.js`;
    const { default: catalogue } = await import(file);
    const name = catalogue['watch.later'];
    assert.notEqual(name, 'Watch Later', tag);
    assert.equal(catalogue['shell.command.later'], name, tag);
    assert.ok(catalogue['watch.later.remove'].includes(name), tag);
  }
});

test('lists take the comma of the language', async (t) => {
  const locale = await load();
  t.after(() => locale.setLanguage('en'));
  const names = ['Ann', 'Bob', 'Eve'];
  const expected = {
    en: 'Ann, Bob, Eve',
    ru: 'Ann, Bob, Eve',
    ar: 'Ann، Bob، Eve',
    fa: 'Ann، Bob، Eve',
    ja: 'Ann、Bob、Eve',
    'zh-Hans': 'Ann、Bob、Eve',
  };
  for (const [tag, text] of Object.entries(expected)) {
    await locale.loadLanguage(tag);
    assert.equal(locale.formatList(names), text, tag);
  }
});

test('storage and recording errors use the tab language', async (t) => {
  const locale = await load();
  t.after(() => locale.setLanguage('en'));
  const { conflictText } =
    await import('../application/static/conflict-strategies.js');
  const { readerOf } = await import('../application/static/recording-remux.js');
  const russian = (await import('../application/static/locale-ru.js')).default;
  await locale.loadLanguage('ru');
  const refused = { code: 'EINVALID', message: 'Not offered' };
  assert.equal(conflictText(refused), russian['error.conflict.strategy']);
  const unknown = { message: 'Storage failure' };
  assert.equal(conflictText(unknown), russian['error.conflict.failed']);
  const file = { size: 10, slice: () => new Blob(['x']) };
  const read = readerOf(file, new AbortController().signal);
  const code = 'recording.error.rangeLength';
  await assert.rejects(read(0, 10), { code, message: russian[code] });
});

test('a refusal of the node is shown in the language of the tab', async (t) => {
  const locale = await load();
  t.after(() => locale.setLanguage('en'));
  const { AccessView } = await import('../application/static/access.js');
  const russian = (await import('../application/static/locale-ru.js')).default;
  await locale.loadLanguage('ru');
  const page = new EventTarget();
  const refusal = new Error('Too many requests');
  const api = {
    on: () => {},
    state: async () => ({ state: 'unknown' }),
    request: async () => {
      throw refusal;
    },
  };
  const notice = Object.assign(new EventTarget(), { paint: () => {} });
  const account = () => '';
  const view = new AccessView({ page, notice, account, report: assert.fail });
  view.bind(api);
  const shown = async (code) => {
    refusal.code = code;
    const detail = { note: '' };
    page.dispatchEvent(new CustomEvent('xxii-access-request', { detail }));
    while (page.busy) await new Promise(setImmediate);
    return page.error;
  };
  assert.equal(await shown('admission/rate'), russian['error.access.rate']);
  assert.equal(await shown('admission/state'), russian['error.access.state']);
  assert.equal(await shown('admission/other'), russian['error.app.request']);
  assert.equal(await shown(500), russian['error.app.request']);
});

test('format fallbacks cover languages the browser may lack', async () => {
  const locale = await load();
  assert.equal(locale.FORMAT_FALLBACK.be, 'ru');
  assert.equal(locale.FORMAT_FALLBACK.jv, 'id');
  await locale.loadLanguage('be');
  assert.equal(locale.formatTag(), 'ru');
  await locale.loadLanguage('de');
  assert.equal(locale.formatTag(), 'de');
  locale.setLanguage('en');
});

test('system and stored tags choose the interface language', async () => {
  const { chosenLanguage } = await load();
  assert.equal(chosenLanguage('ar', ['en']), 'ar');
  assert.equal(chosenLanguage('system', ['de-DE', 'en']), 'de');
  assert.equal(chosenLanguage('', ['ja']), 'ja');
  assert.equal(chosenLanguage('nope', ['fr']), 'fr');
});

test('every catalogue matches English keys and placeholders', async () => {
  const { LANGUAGES } = await load();
  const english = (await import('../application/static/locale-en.js')).default;
  const placeholders = (value) =>
    (JSON.stringify(value).match(/\{[A-Za-z][A-Za-z0-9]*\}/g) ?? [])
      .sort()
      .join();
  for (const tag of LANGUAGES) {
    const catalogue = (await import(`../application/static/locale-${tag}.js`))
      .default;
    assert.deepEqual(Object.keys(catalogue), Object.keys(english), tag);
    for (const key of Object.keys(english)) {
      const source = english[key];
      const text = catalogue[key];
      if (typeof source === 'string') {
        assert.equal(typeof text, 'string', `${tag} ${key}`);
        assert.equal(placeholders(text), placeholders(source), `${tag} ${key}`);
      } else {
        assert.equal(typeof text, 'object', `${tag} ${key}`);
        const forms = new Intl.PluralRules(tag).resolvedOptions();
        assert.deepEqual(
          Object.keys(text).sort(),
          [...forms.pluralCategories].sort(),
          `${tag} ${key}`,
        );
        const known = Object.values(source).map(placeholders);
        for (const form of Object.values(text)) {
          assert.ok(known.includes(placeholders(form)), `${tag} ${key}`);
        }
      }
    }
  }
});

test('worker texts repeat the catalogues', async () => {
  const { LANGUAGES } = await load();
  const texts = (await import('../application/static/worker-texts.js')).default;
  const tags = LANGUAGES.filter((tag) => tag !== 'en');
  assert.deepEqual(Object.keys(texts), tags);
  const keys = Object.keys(texts.ru);
  for (const tag of tags) {
    const catalogue = (await import(`../application/static/locale-${tag}.js`))
      .default;
    const expected = keys.map((key) => [key, catalogue[key]]);
    assert.deepEqual(texts[tag], Object.fromEntries(expected), tag);
  }
});

test('start page texts repeat the catalogues', async () => {
  const { LANGUAGES } = await load();
  const texts = (await import('../application/static/startup-texts.js'))
    .default;
  const keys = {
    title: 'shell.title',
    starting: 'startup.starting',
    startup: 'startup.progress',
    retry: 'startup.retry',
    failed: 'error.shell.start',
    missing: 'startup.missing',
    notFound: 'startup.notFound',
    home: 'startup.home',
    watch: 'watch.pageTitle',
  };
  assert.deepEqual(Object.keys(texts), LANGUAGES);
  for (const tag of LANGUAGES) {
    const catalogue = (await import(`../application/static/locale-${tag}.js`))
      .default;
    assert.ok(texts[tag].watch.endsWith(' · xxii.chat'), tag);
    for (const [name, key] of Object.entries(keys)) {
      assert.equal(texts[tag][name], catalogue[key], `${tag} ${name}`);
    }
  }
});

test('the worker loads its own texts and falls back to English', async () => {
  const locale = await load();
  const german = (await import('../application/static/locale-de.js')).default;
  await locale.loadLanguage('de');
  const { applyWorkerLanguage } =
    await import('../application/static/locale-worker.js');
  assert.equal(locale.t('time.today'), german['time.today']);
  assert.equal(applyWorkerLanguage('de'), 'de');
  assert.equal(locale.t('notice.locked.body'), german['notice.locked.body']);
  assert.equal(locale.t('time.today'), 'Today');
  assert.equal(applyWorkerLanguage(), 'de');
  locale.setLanguage('en');
});
