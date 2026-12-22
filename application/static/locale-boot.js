import {
  bestLanguage,
  currentLanguage,
  directionOf,
  loadLanguage,
} from './locale.js';

const storedLanguage = () => {
  const meta = document.querySelector('meta[name="xxii-appearance"]');
  return (meta?.content ?? '').split(',')[3] ?? '';
};

const applyDocumentLanguage = () => {
  const root = document.documentElement;
  const tag = currentLanguage();
  root.lang = tag;
  root.dir = directionOf(tag);
};

const bootLanguage = async () => {
  const stored = storedLanguage();
  const tag = stored || bestLanguage(navigator.languages);
  await loadLanguage(tag);
  applyDocumentLanguage();
  return currentLanguage();
};

export { applyDocumentLanguage, bootLanguage, storedLanguage };
