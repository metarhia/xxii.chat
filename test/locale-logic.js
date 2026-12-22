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
  assert.equal(matchLanguage('pt-BR'), 'pt');
  assert.equal(matchLanguage('es-MX'), 'es');
  assert.equal(matchLanguage('nope'), '');
  assert.equal(bestLanguage(['zh-TW', 'zh-HK', 'ja']), 'ja');
  assert.equal(bestLanguage(['zh-TW', 'en-GB']), 'en');
  assert.equal(bestLanguage(['zh-TW']), 'en');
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

test('missing keys return the key', async () => {
  const { t, setLanguage } = await load();
  setLanguage('en');
  assert.equal(t('no.such.key'), 'no.such.key');
});

test('dates, sizes and plurals follow the active language', async () => {
  const locale = await load();
  locale.setLanguage('en');
  const stamp = new Date(2026, 11, 22, 14, 30).getTime();
  assert.equal(locale.dayLabel(Date.now()), 'Today');
  assert.match(locale.timeOf(stamp), /02:30|14:30/);
  assert.match(locale.formatSize(1536), /^\(.+\)$/);
});

test('format fallbacks cover languages the browser may lack', async () => {
  const { FORMAT_FALLBACK } = await load();
  assert.equal(FORMAT_FALLBACK.be, 'ru');
  assert.equal(FORMAT_FALLBACK.jv, 'id');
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
    missing: 'startup.missing',
    notFound: 'startup.notFound',
    home: 'startup.home',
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
