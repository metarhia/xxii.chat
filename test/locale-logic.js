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
