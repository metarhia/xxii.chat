import { chosenLanguage, setCatalogue, setLanguage } from './locale.js';
import texts from './worker-texts.js';

let chosen = '';

const applyWorkerLanguage = (tag = '') => {
  for (const [name, catalogue] of Object.entries(texts)) {
    setCatalogue(name, catalogue);
  }
  if (tag) chosen = tag;
  const languages = globalThis.navigator?.languages ?? [];
  return setLanguage(chosenLanguage(chosen, languages));
};

export { applyWorkerLanguage };
