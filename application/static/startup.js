import { chosenLanguage } from './locale.js';
import { applyDocumentLanguage, storedLanguage } from './locale-boot.js';
import texts from './startup-texts.js';

const tag = chosenLanguage(storedLanguage(), navigator.languages);
const copy = texts[tag] ?? texts.en;
applyDocumentLanguage(tag);
const status = document.querySelector('[role="status"]');
const progress = document.querySelector('[role="progressbar"]');
const retry = document.querySelector('[data-startup] button');
if (status && status.textContent.startsWith('Starting')) {
  status.textContent = copy.starting;
}
const startup = document.querySelector('[data-failed]');
if (startup) {
  const failure = startup.dataset.failed;
  startup.dataset.failed = copy.failed;
  if (status?.textContent === failure) status.textContent = copy.failed;
}
if (progress) progress.setAttribute('aria-label', copy.startup);
if (retry) retry.textContent = copy.retry;
const title = document.querySelector('title');
if (title?.textContent === 'XXII Chat') title.textContent = copy.title;
if (title?.textContent.startsWith('Watch')) title.textContent = copy.watch;
const missing = document.querySelector('[data-missing]');
if (missing) {
  if (title) title.textContent = `${copy.title} - ${copy.missing}`;
  missing.querySelector('h2').textContent = copy.missing;
  missing.querySelector('[data-missing-text]').textContent = copy.notFound;
  missing.querySelector('a').textContent = copy.home;
}
