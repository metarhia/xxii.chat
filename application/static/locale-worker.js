import english from './locale-en.js';
import { bestLanguage, loadLanguage, setCatalogue } from './locale.js';

const catalogues = { en: english };

const applyWorkerLanguage = async (tag = '') => {
  for (const [name, texts] of Object.entries(catalogues)) {
    if (name !== 'en') setCatalogue(name, texts);
  }
  const next = tag || bestLanguage(globalThis.navigator?.languages ?? []);
  return loadLanguage(next);
};

export { applyWorkerLanguage, catalogues };
