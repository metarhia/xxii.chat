import english from './locale-en.js';

const LANGUAGES = [
  'en',
  'ru',
  'uk',
  'be',
  'pl',
  'cs',
  'de',
  'nl',
  'fr',
  'es',
  'pt',
  'it',
  'el',
  'tr',
  'ar',
  'he',
  'fa',
  'hi',
  'bn',
  'zh-Hans',
  'ja',
  'ko',
  'vi',
  'id',
  'ms',
  'jv',
];
const LANGUAGE_SET = new Set(LANGUAGES);
const RTL = new Set(['ar', 'he', 'fa']);
const FORMAT_FALLBACK = { be: 'ru', jv: 'id' };
const HANT_REGIONS = new Set(['TW', 'HK', 'MO']);
const FSI = '\u2068';
const PDI = '\u2069';
const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9]*)\}/g;
const SIZE_UNITS = ['byte', 'kilobyte', 'megabyte'];
const TIME_OPTIONS = { hour: '2-digit', minute: '2-digit' };
const DATE_OPTIONS = {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
};
const DAY_OPTIONS = { month: '2-digit', day: '2-digit' };
const LABEL_OPTIONS = { weekday: 'long', month: 'long', day: 'numeric' };
const SHORT_OPTIONS = { month: 'short', day: 'numeric' };
const YEAR_OPTIONS = { ...SHORT_OPTIONS, year: 'numeric' };

let language = 'en';
const catalogues = { en: english };
const cache = new Map();

const localeOf = (tag) => {
  try {
    return new Intl.Locale(tag);
  } catch {
    return null;
  }
};

const chineseOf = (locale) => {
  if (locale.script === 'Hans') return 'zh-Hans';
  if (locale.script === 'Hant' || HANT_REGIONS.has(locale.region)) return '';
  return locale.maximize().script === 'Hans' ? 'zh-Hans' : '';
};

const matchLanguage = (tag) => {
  if (typeof tag !== 'string' || tag === '') return '';
  const locale = localeOf(tag);
  if (!locale) return '';
  if (locale.language === 'zh') return chineseOf(locale);
  if (LANGUAGE_SET.has(locale.toString())) return locale.toString();
  if (LANGUAGE_SET.has(locale.language)) return locale.language;
  return '';
};

const bestLanguage = (tags) => {
  const list = Array.isArray(tags) ? tags : [];
  let isTraditional = false;
  for (const tag of list) {
    const found = matchLanguage(tag);
    if (found && !(isTraditional && tag === 'zh')) return found;
    if (!found && localeOf(tag)?.language === 'zh') isTraditional = true;
  }
  return 'en';
};

const chosenLanguage = (stored, tags) => {
  if (typeof stored === 'string' && stored !== '' && stored !== 'system') {
    return matchLanguage(stored) || bestLanguage(tags);
  }
  return bestLanguage(tags);
};

const directionOf = (tag = language) => (RTL.has(tag) ? 'rtl' : 'ltr');

const formatTag = () => FORMAT_FALLBACK[language] ?? language;

const formatter = (kind, create) => {
  const key = `${kind}:${formatTag()}`;
  const found = cache.get(key);
  if (found) return found;
  const value = create(formatTag());
  cache.set(key, value);
  return value;
};

const numberFormat = () =>
  formatter('number', (tag) => new Intl.NumberFormat(tag));

const formatNumber = (value) => numberFormat().format(value);

const isolate = (value) => {
  const text = `${value ?? ''}`;
  if (text === '') return '';
  if (text.includes(FSI)) return text;
  return `${FSI}${text}${PDI}`;
};

const valueOf = (params, name) => {
  const value = params?.[name];
  if (typeof value === 'number' && Number.isFinite(value)) {
    return isolate(formatNumber(value));
  }
  return isolate(value ?? '');
};

const fill = (template, params) =>
  template.replace(PLACEHOLDER, (_, name) => valueOf(params, name));

const pluralForm = (count) =>
  formatter(`plural:${language}`, () => new Intl.PluralRules(language)).select(
    count,
  );

const entryOf = (key) => {
  const active = catalogues[language];
  if (active && Object.hasOwn(active, key)) return active[key];
  if (Object.hasOwn(english, key)) return english[key];
  return key;
};

const templateOf = (entry, params) => {
  if (typeof entry === 'string') return entry;
  if (!entry || typeof entry !== 'object') return '';
  const count = Number(params?.count);
  const form = Number.isFinite(count) ? pluralForm(count) : 'other';
  return entry[form] ?? entry.other ?? '';
};

const t = (key, params) => fill(templateOf(entryOf(key), params), params);

const raw = (key, params) => templateOf(entryOf(key), params);

const bare = (text) => text.replaceAll(FSI, '').replaceAll(PDI, '');

const plain = (key, params) => bare(t(key, params));

const setCatalogue = (tag, texts) => {
  catalogues[tag] = texts;
};

const setLanguage = (tag) => {
  const next = matchLanguage(tag) || 'en';
  language = next;
  return language;
};

const loadLanguage = async (tag) => {
  const next = matchLanguage(tag) || 'en';
  if (next !== 'en' && !catalogues[next]) {
    try {
      const loaded = await import(`./locale-${next}.js`);
      catalogues[next] = loaded.default;
    } catch {
      catalogues[next] = english;
    }
  }
  language = next;
  return language;
};

const currentLanguage = () => language;

const formatTime = (kind, options, timestamp) => {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';
  const create = (tag) => new Intl.DateTimeFormat(tag, options);
  return formatter(kind, create).format(date);
};

const timeOf = (timestamp) => formatTime('time', TIME_OPTIONS, timestamp);

const dateOf = (timestamp) => formatTime('date', DATE_OPTIONS, timestamp);

const shortDateOf = (timestamp, withYear = false) =>
  withYear
    ? formatTime('year', YEAR_OPTIONS, timestamp)
    : formatTime('short', SHORT_OPTIONS, timestamp);

const dayKey = (timestamp) => new Date(timestamp).toDateString();

const dayOf = (timestamp) => {
  if (!timestamp) return '';
  if (dayKey(timestamp) === dayKey(Date.now())) return timeOf(timestamp);
  return formatTime('day', DAY_OPTIONS, timestamp);
};

const dayLabel = (timestamp) => {
  const key = dayKey(timestamp);
  const today = new Date(Date.now());
  if (key === today.toDateString()) return t('time.today');
  today.setDate(today.getDate() - 1);
  if (key === today.toDateString()) return t('time.yesterday');
  return formatTime('label', LABEL_OPTIONS, timestamp);
};

const formatSize = (bytes) => {
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < SIZE_UNITS.length - 1) {
    value /= 1024;
    unit++;
  }
  const digits = unit === 0 ? 0 : 1;
  const text = formatter(
    `size:${unit}:${digits}`,
    (tag) =>
      new Intl.NumberFormat(tag, {
        style: 'unit',
        unit: SIZE_UNITS[unit],
        unitDisplay: 'short',
        maximumFractionDigits: digits,
        minimumFractionDigits: 0,
      }),
  ).format(value);
  return `(${text})`;
};

const formatDecimal = (value, digits) =>
  formatter(
    `decimal:${digits}`,
    (tag) =>
      new Intl.NumberFormat(tag, {
        useGrouping: false,
        maximumFractionDigits: digits,
        minimumFractionDigits: digits,
      }),
  ).format(value);

const compareText = (left, right) =>
  formatter('collator', (tag) => new Intl.Collator(tag)).compare(left, right);

const formatList = (items) => items.join(t('list.separator'));

export { LANGUAGES, FORMAT_FALLBACK, PLACEHOLDER };
export { matchLanguage, bestLanguage, chosenLanguage, directionOf };
export { formatTag };
export { t, raw, plain, bare, isolate, fill, pluralForm };
export { setCatalogue, setLanguage, loadLanguage, currentLanguage };
export { timeOf, dateOf, dayKey, dayOf, dayLabel, shortDateOf };
export { formatSize, formatNumber, formatDecimal };
export { compareText, formatList };
