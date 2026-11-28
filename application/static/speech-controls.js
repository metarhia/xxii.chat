import { defaultLanguage, languageOf } from './speech.js';
import { recognize, speechMessage, NO_TRANSCRIPT } from './speech.js';

const COMMON_LANGUAGES = [
  'ar-SA',
  'bn-BD',
  'cs-CZ',
  'da-DK',
  'de-DE',
  'el-GR',
  'en-GB',
  'en-US',
  'es-ES',
  'es-MX',
  'fi-FI',
  'fr-CA',
  'fr-FR',
  'he-IL',
  'hi-IN',
  'hu-HU',
  'id-ID',
  'it-IT',
  'ja-JP',
  'ko-KR',
  'nl-NL',
  'no-NO',
  'pl-PL',
  'pt-BR',
  'pt-PT',
  'ro-RO',
  'ru-RU',
  'sk-SK',
  'sv-SE',
  'th-TH',
  'tr-TR',
  'uk-UA',
  'ur-PK',
  'vi-VN',
  'zh-CN',
  'zh-HK',
  'zh-TW',
];

const languageOptions = (...extra) => {
  const display = new Intl.DisplayNames([defaultLanguage()], {
    type: 'language',
  });
  const voices = globalThis.speechSynthesis?.getVoices() ?? [];
  const tags = [...navigator.languages, ...COMMON_LANGUAGES, ...extra];
  const names = new Map();
  for (const tag of [...tags, ...voices.map(({ lang }) => lang)]) {
    try {
      const language = languageOf(tag);
      if (language) names.set(language, display.of(language));
    } catch {
      continue;
    }
  }
  return [...names].sort((a, b) => a[1].localeCompare(b[1]));
};

let active = null;

const stopTranscription = (root) => {
  if (!active || (root && !root.contains(active.output))) return false;
  const { output, controller } = active;
  active = null;
  controller.abort();
  output.textContent = 'Transcription stopped';
  return true;
};

const transcribeMedia = async (load, language, signal) => {
  const source = await load(signal);
  signal.throwIfAborted();
  if (!source) throw new Error('Media is unavailable');
  const objectUrl = typeof source !== 'string';
  const url = objectUrl ? URL.createObjectURL(source) : source;
  try {
    const task = recognize({ language, url, signal });
    return await task.result;
  } finally {
    if (objectUrl) URL.revokeObjectURL(url);
  }
};

const bindTranscript = (toggle, output, options) => {
  const { load, language, prepare, name } = options;
  const hasIcon = Boolean(toggle.firstElementChild);
  let transcript = '';
  let lastLanguage = '';
  output.setAttribute('role', 'status');
  const paint = (show) => {
    output.hidden = !show;
    const action = show ? 'Hide transcript' : 'Show transcript';
    const label = name ? `${action} for ${name}` : action;
    toggle.setAttribute('aria-label', label);
    toggle.setAttribute('aria-expanded', String(show));
    toggle.title = label;
    if (!hasIcon) toggle.textContent = action;
  };
  paint(false);
  toggle.onclick = async () => {
    if (!output.hidden) {
      stopTranscription(output);
      paint(false);
      return;
    }
    const lang = language() || defaultLanguage();
    if (transcript && lastLanguage === lang) return void paint(true);
    if (prepare?.() === false) return;
    paint(true);
    stopTranscription();
    output.textContent = 'Transcribing…';
    const controller = new AbortController();
    const request = { output, controller };
    active = request;
    try {
      const text = await transcribeMedia(load, lang, controller.signal);
      if (active !== request) return;
      transcript = text;
      lastLanguage = lang;
      output.textContent = text || NO_TRANSCRIPT;
    } catch (error) {
      if (active === request) output.textContent = speechMessage(error);
    } finally {
      if (active === request) active = null;
    }
  };
};

export { bindTranscript, languageOptions, stopTranscription };
