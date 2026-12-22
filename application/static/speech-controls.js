import {
  defaultLanguage,
  languageOf,
  preferredSpeechLanguages,
} from './speech.js';
import { transcribe, transcriptResult, transcriptFailure } from './speech.js';
import { compareText, t } from './locale.js';
import { button, element, optionOf } from './view.js';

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
  const preferred = new Set(preferredSpeechLanguages(voices));
  const tags = [...preferred, ...COMMON_LANGUAGES, ...extra];
  const names = new Map();
  for (const tag of [...tags, ...voices.map(({ lang }) => lang)]) {
    try {
      const language = languageOf(tag);
      if (language) names.set(language, display.of(language));
    } catch {
      continue;
    }
  }
  const options = [...names];
  return [
    ...options.filter(([tag]) => preferred.has(tag)),
    ...options
      .filter(([tag]) => !preferred.has(tag))
      .sort((a, b) => compareText(a[1], b[1])),
  ];
};

const transcriptLanguagePicker = (choose) => {
  const panel = element('div', 'transcript-language');
  const select = element('select');
  select.setAttribute('aria-label', t('chat.speech.language'));
  const placeholder = optionOf('', t('chat.speech.chooseLanguage'));
  placeholder.disabled = true;
  select.append(placeholder);
  for (const [tag, name] of languageOptions()) {
    select.append(optionOf(tag, name));
  }
  select.value = '';
  const retry = button(t('chat.speech.retry'), () => choose(select.value));
  retry.disabled = true;
  select.onchange = () => {
    retry.disabled = !select.value;
  };
  panel.append(select, retry);
  return panel;
};

let active = null;

const stopTranscription = (root) => {
  if (!active || (root && !root.contains(active.output))) return false;
  const { status, controller } = active;
  active = null;
  controller.abort();
  status.textContent = t('chat.speech.stopped');
  return true;
};

const transcribeMedia = async (load, language, signal, cloud) => {
  const source = await load(signal);
  signal.throwIfAborted();
  if (!source) {
    const error = new Error(t('error.chat.media'));
    error.code = 'error.chat.media';
    throw error;
  }
  return transcribe(source, { language, signal, cloud });
};

const localOnly = (run) => run(false);

const bindTranscript = (toggle, output, options) => {
  const { load, language, setLanguage, prepare, name } = options;
  const speech = options.speech ?? localOnly;
  const hasIcon = Boolean(toggle.firstElementChild);
  let transcript = '';
  let lastLanguage = '';
  const status = element('p', 'speech-transcript-status');
  status.setAttribute('role', 'status');
  output.append(status);
  const paint = (show) => {
    output.hidden = !show;
    const action = show ? t('chat.speech.hide') : t('chat.speech.show');
    const named = show ? 'chat.speech.hideFor' : 'chat.speech.showFor';
    const label = name ? t(named, { name }) : action;
    toggle.setAttribute('aria-label', label);
    toggle.setAttribute('aria-expanded', String(show));
    toggle.title = label;
    if (!hasIcon) toggle.textContent = action;
  };
  paint(false);
  const start = async (lang, save = false) => {
    if (prepare?.() === false) return;
    if (save) {
      setLanguage(lang);
      toggle.focus({ preventScroll: true });
    }
    paint(true);
    stopTranscription();
    output.replaceChildren(status);
    status.textContent = t('chat.speech.working');
    const controller = new AbortController();
    const request = { output, status, controller };
    active = request;
    const { signal } = controller;
    const result = await speech((cloud) =>
      transcribeMedia(load, lang, signal, cloud),
    ).then(transcriptResult, transcriptFailure);
    if (active !== request) return;
    active = null;
    transcript = result.transcript;
    lastLanguage = lang;
    status.textContent = result.status || transcript;
    if (result.retryLanguage) {
      output.append(transcriptLanguagePicker((value) => start(value, true)));
    }
  };
  toggle.onclick = () => {
    if (!output.hidden) {
      stopTranscription(output);
      paint(false);
      return;
    }
    const lang = language();
    if (transcript && lastLanguage === lang) return void paint(true);
    start(lang);
  };
};

export { bindTranscript, languageOptions, stopTranscription };
export { transcriptLanguagePicker };

const withTranscript = (file, transcript) => {
  const wrapper = element('div', 'file-with-transcript');
  wrapper.append(file, transcript);
  return wrapper;
};

const retainTranscripts = (previous, next) => {
  const selector = '[data-transcript]';
  const retained = new Map(
    Array.from(previous.querySelectorAll(selector), (element) => [
      element.dataset.transcript,
      element,
    ]),
  );
  for (const element of next.querySelectorAll(selector)) {
    const old = retained.get(element.dataset.transcript);
    if (old) element.replaceWith(old);
  }
};

export { withTranscript, retainTranscripts };
