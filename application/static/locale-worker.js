import { bestLanguage, loadLanguage, setCatalogue } from './locale.js';
import texts from './worker-texts.js';

let chosen = '';

const applyWorkerLanguage = async (tag = '') => {
  if (tag) chosen = tag;
  for (const [name, catalogue] of Object.entries(texts)) {
    setCatalogue(name, catalogue);
  }
  const languages = globalThis.navigator?.languages ?? [];
  return loadLanguage(chosen || bestLanguage(languages));
};

export { applyWorkerLanguage };
