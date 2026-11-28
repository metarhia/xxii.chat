import { button, element, openCollection } from './collection-dialog.js';
import { canTranscribe, defaultLanguage, languageOf } from './speech.js';
import { recognize, speak } from './speech.js';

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

let listId = 0;

const field = (label, input) => {
  const row = element('label', 'collection-field');
  row.append(element('span', '', label), input);
  return row;
};

const languageInput = (listen) => {
  const input = element('input');
  const list = element('datalist');
  list.id = `speech-languages-${++listId}`;
  input.setAttribute('list', list.id);
  input.spellcheck = false;
  input.autocomplete = 'off';
  input.placeholder = 'Browser default';
  if (!listen && globalThis.LanguageDetector) input.placeholder = 'Auto-detect';
  const display = new Intl.DisplayNames([defaultLanguage()], {
    type: 'language',
  });
  const populate = () => {
    const voices = globalThis.speechSynthesis?.getVoices() ?? [];
    const tags = [...navigator.languages, ...COMMON_LANGUAGES];
    const names = new Map();
    for (const tag of [...tags, ...voices.map(({ lang }) => lang)]) {
      try {
        const language = languageOf(tag);
        names.set(language, display.of(language));
      } catch {
        continue;
      }
    }
    const ordered = [...names].sort((a, b) => a[1].localeCompare(b[1]));
    list.replaceChildren(
      ...ordered.map(([tag, name]) => {
        const option = element('option');
        option.value = tag;
        option.label = name;
        return option;
      }),
    );
  };
  populate();
  return { input, list, populate };
};

const readLanguage = (input, fallback) => {
  if (!input.value.trim()) return fallback;
  try {
    return languageOf(input.value);
  } catch {
    throw new Error('Choose a language or enter a language tag such as uk-UA.');
  }
};

const openTranscript = ({ source, insert } = {}) => {
  let session;
  const dialog = openCollection('Speech to text', (body, close) => {
    const { input, list } = languageInput(true);
    const picker = element('input');
    picker.type = 'file';
    picker.accept = 'audio/*,video/*';
    const media = canTranscribe();
    const status = element('p', 'muted');
    status.setAttribute('role', 'status');
    const transcript = element('textarea');
    transcript.rows = 6;
    const copy = button('Copy text', async () => {
      try {
        await navigator.clipboard.writeText(transcript.value);
        status.textContent = 'Copied to clipboard.';
      } catch {
        transcript.select();
        status.textContent = 'The transcript is selected for copying.';
      }
    });
    const use = button('Insert into draft', () => {
      if (insert?.(transcript.value.trim()) !== false) close();
      else status.textContent = 'The transcript cannot fit in this draft.';
    });
    use.hidden = !insert;
    let stop;
    const start = button('');
    const finish = button('Finish', () => {
      finish.disabled = true;
      status.textContent = 'Finishing transcription…';
      stop?.();
    });
    const paint = () => {
      const file = source || picker.files[0];
      start.textContent = file ? 'Transcribe' : 'Start microphone';
      start.disabled = Boolean(session) || (Boolean(file) && !media);
      finish.hidden = !session;
      copy.disabled = use.disabled =
        Boolean(session) || !transcript.value.trim();
      transcript.readOnly = input.disabled = picker.disabled = Boolean(session);
    };
    const run = async () => {
      if (session) return;
      let language;
      try {
        language = readLanguage(input, defaultLanguage());
      } catch (error) {
        status.textContent = error.message;
        return;
      }
      const controller = new AbortController();
      const { signal } = controller;
      const file = picker.files[0];
      session = controller;
      finish.disabled = true;
      transcript.value = '';
      paint();
      let objectUrl;
      try {
        let url;
        if (source || file) {
          status.textContent = 'Opening media…';
          const data = source ? await source.load(signal) : file;
          signal.throwIfAborted();
          if (!data) {
            throw new Error('Media is unavailable. Try again shortly.');
          }
          if (typeof data === 'string') url = data;
          else url = objectUrl = URL.createObjectURL(data);
        }
        const task = recognize({
          language,
          url,
          signal,
          update: (text) => {
            transcript.value = text;
            transcript.scrollTop = transcript.scrollHeight;
          },
        });
        stop = task.stop;
        finish.disabled = false;
        status.textContent = url ? 'Transcribing media…' : 'Listening…';
        transcript.value = await task.result;
        status.textContent = transcript.value
          ? 'Transcript ready.'
          : 'No speech was recognized.';
      } catch (error) {
        if (!signal.aborted) status.textContent = error.message;
      } finally {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        stop = null;
        session = null;
        paint();
      }
    };
    start.onclick = run;
    picker.onchange = transcript.oninput = paint;
    const controls = element('div', 'collection-toolbar');
    controls.append(start, finish, copy, use);
    body.append(field('Spoken language', input), list);
    if (source) body.append(element('p', '', source.name));
    else if (media) body.append(field('Audio or video file', picker));
    body.append(
      element(
        'p',
        'muted',
        'Your browser may send audio to its speech service.',
      ),
      controls,
      status,
      field('Transcript', transcript),
    );
    paint();
  });
  dialog.addEventListener('close', () => session?.abort());
  return dialog;
};

const openReadAloud = (value) => {
  let session;
  let removeVoices;
  const dialog = openCollection('Read aloud', (body) => {
    const { input, list, populate } = languageInput(false);
    const audio = globalThis.speechSynthesis;
    audio.addEventListener('voiceschanged', populate);
    removeVoices = () => audio.removeEventListener('voiceschanged', populate);
    const text = element('textarea');
    text.rows = 6;
    text.value = value;
    const status = element('p', 'muted');
    status.setAttribute('role', 'status');
    const start = button('Read aloud');
    const stop = button('Stop', () => session?.abort());
    const paint = () => {
      start.disabled = Boolean(session) || !text.value.trim();
      stop.disabled = !session;
      input.disabled = text.readOnly = Boolean(session);
    };
    start.onclick = async () => {
      if (session) return;
      let language;
      try {
        language = readLanguage(input, '');
      } catch (error) {
        status.textContent = error.message;
        return;
      }
      session = new AbortController();
      const { signal } = session;
      paint();
      status.textContent = 'Preparing voice…';
      try {
        await speak(text.value.trim(), language, signal, (detected) => {
          status.textContent = detected
            ? `Speaking (${detected})…`
            : 'Speaking…';
        });
        status.textContent = 'Finished reading.';
      } catch (error) {
        status.textContent = signal.aborted ? 'Stopped.' : error.message;
      } finally {
        session = null;
        paint();
      }
    };
    text.oninput = paint;
    const controls = element('div', 'collection-toolbar');
    controls.append(start, stop);
    body.append(
      field('Text', text),
      field('Language', input),
      list,
      controls,
      status,
    );
    paint();
  });
  dialog.addEventListener('close', () => {
    session?.abort();
    removeVoices();
  });
  return dialog;
};

export { openTranscript, openReadAloud };
