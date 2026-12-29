import {
  chosenLanguage,
  currentLanguage,
  directionOf,
  loadLanguage,
} from './locale.js';

const storedLanguage = () => {
  const meta = document.querySelector('meta[name="xxii-appearance"]');
  return (meta?.content ?? '').split(',')[3] ?? '';
};

const applyDocumentLanguage = (tag = currentLanguage()) => {
  const root = document.documentElement;
  root.lang = tag;
  root.dir = directionOf(tag);
};

const bootLanguage = async () => {
  await loadLanguage(chosenLanguage(storedLanguage(), navigator.languages));
  applyDocumentLanguage();
};

export { applyDocumentLanguage, bootLanguage, storedLanguage };
