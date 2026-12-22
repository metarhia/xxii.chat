import { bestLanguage, directionOf, matchLanguage } from './locale.js';
import texts from './startup-texts.js';

const languageOf = () => {
  const meta = document.querySelector('meta[name="xxii-appearance"]');
  const stored = (meta?.content ?? '').split(',')[3] ?? '';
  return matchLanguage(stored) || bestLanguage(navigator.languages);
};

const fillStartup = () => {
  const tag = languageOf();
  const copy = texts[tag] ?? texts.en;
  const root = document.documentElement;
  root.lang = tag;
  root.dir = directionOf(tag);
  const status = document.querySelector('[role="status"]');
  const progress = document.querySelector('[role="progressbar"]');
  const retry = document.querySelector('[data-startup] button');
  if (status && status.textContent.startsWith('Starting')) {
    status.textContent = copy.starting;
  }
  if (progress) progress.setAttribute('aria-label', copy.startup);
  if (retry) retry.textContent = copy.retry;
  const title = document.querySelector('title');
  if (title?.textContent === 'XXII Chat') title.textContent = copy.title;
  if (title?.textContent.startsWith('Watch')) title.textContent = copy.watch;
  const missing = document.querySelector('[data-missing]');
  if (!missing) return;
  missing.querySelector('h2').textContent = copy.missing;
  missing.querySelector('[data-missing-text]').textContent = copy.notFound;
  missing.querySelector('a').textContent = copy.home;
};

fillStartup();

export { fillStartup, languageOf };
