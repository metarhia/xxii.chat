import { chatOf, isChat } from './chat-entry.js';
import { isDeleted } from './chat.js';
import { captureNote } from './chat-media.js';
import { askConfirm } from './confirm-dialog.js';
import { createIcon } from './icons.js';
import { plainOf } from './markdown.js';
import { canSpeak, canTranscribe, canRecognizeTrack } from './speech.js';
import { defaultLanguage, recognize, speak, speechMessage } from './speech.js';
import { transcribe, transcriptResult, transcriptFailure } from './speech.js';
import { LOCAL_ONLY, cloudSpeech, setCloudSpeech } from './speech.js';
import { canRecognizeLocally } from './speech.js';
import { bindTranscript, stopTranscription } from './speech-controls.js';
import { isVideoFile } from './video-library.js';
import { button, element } from './view.js';

const isOpenChat = (scope) => isChat(scope) && chatOf(scope).mode !== 'closed';

const canUseCloud = (scope) => isOpenChat(scope) || cloudSpeech() === 'on';

const askCloud = async () => {
  const allowed = await askConfirm({
    title: 'Use the speech service of the browser?',
    lines: [
      'This device cannot turn speech into text or read text aloud by itself.',
      'In closed and direct chats the browser would send the audio or the ' +
        'text to the company that makes the browser.',
      'The choice stays on this device. Change it in Settings, Media.',
    ],
    action: 'Allow',
  });
  setCloudSpeech(allowed);
  return allowed;
};

const offerCloud = async (scope, hasLocal) => {
  if (cloudSpeech() !== '' || isOpenChat(scope)) return;
  const isLocal = await hasLocal();
  if (!isLocal) await askCloud();
};

const askAfter = (scope, error) => {
  const isUnasked = cloudSpeech() === '' && !isOpenChat(scope);
  if (error?.code !== LOCAL_ONLY || !isUnasked) return false;
  return askCloud();
};

const withSpeech = async (scope, run) => {
  try {
    return await run(canUseCloud(scope));
  } catch (error) {
    const allowed = await askAfter(scope, error);
    if (!allowed) throw error;
    return run(true);
  }
};

const isSpeechMedia = (file) =>
  isVideoFile(file) ||
  (file.type ?? file.mime)?.startsWith('audio/') ||
  /\.(?:aac|flac|m4a|mp3|oga|ogg|opus|wav)$/i.test(file.name);

class ChatSpeech {
  notes = new WeakMap();
  #reading = null;
  #dictation = null;
  #closer = null;

  constructor(app) {
    this.app = app;
  }

  get dictating() {
    return this.#dictation !== null;
  }

  isReading(id) {
    return this.#reading?.id === id;
  }

  readMessage(id) {
    const record = this.app.recordOf(id);
    if (!record || isDeleted(record)) return;
    const text = [record.title, plainOf(record.content ?? '')];
    this.read(text.filter(Boolean).join('\n'), id);
  }

  paint(id, control) {
    const { messageList, composerView } = this.app;
    const button =
      control ?? (id ? messageList.readControl(id) : composerView.readButton);
    if (!button) return;
    const active = this.#reading?.id === id;
    const pressed = String(active);
    if (button.getAttribute('aria-pressed') === pressed) return;
    button.setAttribute('aria-pressed', pressed);
    button.replaceChildren(createIcon(active ? 'stop' : 'speaker'));
    const label = active ? 'Stop reading' : 'Read aloud';
    button.title = id ? `${label} (L)` : label;
  }

  #finishReading(reading) {
    if (this.#reading !== reading) return;
    this.#reading = null;
    this.paint(reading.id);
  }

  stop() {
    const reading = this.#reading;
    if (!reading) return false;
    reading.controller.abort();
    this.#finishReading(reading);
    return true;
  }

  async read(text, id = '') {
    if (!canSpeak()) return;
    const isCurrent = this.#reading?.id === id;
    if (isCurrent) return void this.stop();
    const value = text.trim();
    if (!value) return;
    this.stop();
    const controller = new AbortController();
    const reading = { id, controller };
    this.#reading = reading;
    this.paint(id);
    const { signal } = controller;
    try {
      const { speechLanguage } = this.app.settings.appearance.settings;
      await withSpeech(this.app.chat, (cloud) =>
        speak(value, speechLanguage, signal, cloud),
      );
    } catch (error) {
      if (!signal.aborted) {
        this.app.showNotification(speechMessage(error), 'warning');
      }
    } finally {
      this.#finishReading(reading);
    }
  }

  transcriptOf(file, load, scope = file.scope) {
    if (!isSpeechMedia(file) || !canTranscribe()) return null;
    const toggle = button('');
    toggle.classList.add('speech-tool');
    toggle.append(createIcon('transcript'));
    const output = element('div', 'speech-transcript');
    const source = JSON.stringify([
      file.id,
      scope,
      file.blob,
      file.mime,
      file.name,
      file.size,
      file.length,
    ]);
    toggle.dataset.transcript = `${source}/toggle`;
    output.dataset.transcript = `${source}/output`;
    const { app } = this;
    bindTranscript(toggle, output, {
      name: file.name,
      load,
      language: () => app.settings.appearance.settings.dictationLanguage,
      setLanguage: (value) => {
        app.settings.appearance.set('dictationLanguage', value);
      },
      prepare: () => this.#prepare(),
      speech: (run) => withSpeech(scope, run),
    });
    return { toggle, output };
  }

  #prepare() {
    if (this.app.composerView.mediaHost.firstElementChild) {
      this.app.showNotification('Finish or cancel the recording first');
      return false;
    }
    this.cancel();
    return true;
  }

  #openMedia(open) {
    const host = this.app.composerView.mediaHost;
    const active = host.firstElementChild;
    if (active) return void active.focus({ preventScroll: true });
    this.cancel();
    stopTranscription();
    this.app.media.close();
    this.stop();
    this.#closer = open(host);
  }

  closeMedia(isEscape) {
    return this.#closer?.(isEscape) ?? false;
  }

  #paintDictation(status = '') {
    this.app.composerView.paintDictation(Boolean(this.#dictation), status);
  }

  cancel() {
    if (!this.#dictation) return false;
    this.#dictation.controller.abort();
    this.#dictation = null;
    this.#paintDictation();
    return true;
  }

  close() {
    this.closeMedia();
    this.cancel();
    stopTranscription();
  }

  async dictate() {
    const { app } = this;
    if (this.#dictation) {
      this.#dictation.stop();
      app.composerView.dictationStatus = 'Finishing dictation…';
      return;
    }
    if (app.contactState(app.chat)) return;
    const recording = app.composerView.mediaHost.firstElementChild;
    if (recording) return void recording.focus({ preventScroll: true });
    stopTranscription();
    app.media.close();
    this.stop();
    const controller = new AbortController();
    const { signal } = controller;
    const { chat } = app;
    const { dictationLanguage } = app.settings.appearance.settings;
    const language = dictationLanguage || defaultLanguage();
    const cloud = canUseCloud(chat);
    const { result, stop } = recognize({ language, signal, cloud });
    const session = { controller, stop };
    this.#dictation = session;
    this.#paintDictation('Listening…');
    let failure = null;
    try {
      const text = await result;
      if (this.#dictation !== session) return;
      if (text) {
        this.#insertDictation(text);
      } else {
        app.showNotification(
          'The recognizer could not turn your dictation into text',
        );
      }
    } catch (error) {
      if (!signal.aborted) failure = error;
    } finally {
      if (this.#dictation === session) {
        this.#dictation = null;
        this.#paintDictation();
      }
    }
    if (!failure) return;
    if (await askAfter(chat, failure)) return void this.dictate();
    app.showNotification(speechMessage(failure), 'warning');
  }

  #insertDictation(text) {
    const input = this.app.composerView.input;
    const { value, selectionStart: start, selectionEnd: end } = input;
    const prefix = /\S/.test(value[start - 1] ?? '') ? ' ' : '';
    const suffix = /\S/.test(value[end] ?? '') ? ' ' : '';
    const replacement = `${prefix}${text}${suffix}`;
    if (value.length - (end - start) + replacement.length > input.maxLength) {
      this.app.showNotification(
        'The dictation cannot fit in this draft',
        'warning',
      );
      return;
    }
    input.setRangeText(replacement, start, end, 'end');
    this.app.saveDraft();
    input.focus();
  }

  async openNote(kind) {
    const { app } = this;
    if (app.contactState(app.chat)) return;
    const { chat } = app;
    const accept = (file, data, transcription, controller) => {
      const note = {
        data,
        controller,
        mode: 'audio',
        transcript: '',
        status: '',
        retryLanguage: false,
      };
      if (transcription) note.status = 'Transcribing…';
      this.notes.set(file, note);
      app.addFiles([file], chat);
      if (transcription) this.#finishTranscript(file, note, transcription);
    };
    const trigger = app.composerView.noteButton(kind);
    const combined = kind === 'voice' && canRecognizeTrack();
    const { dictationLanguage } = app.settings.appearance.settings;
    const language = combined ? dictationLanguage : undefined;
    if (combined) {
      const tag = dictationLanguage || defaultLanguage();
      await offerCloud(chat, () => canRecognizeLocally(tag));
    }
    const cloud = canUseCloud(chat);
    const notice = (message) => app.showNotification(message, 'warning');
    const options = { accept, trigger, language, notice, cloud };
    this.#openMedia((host) => captureNote(host, kind, options));
  }

  stopNote(file) {
    this.notes.get(file)?.controller?.abort();
  }

  dropNote(file) {
    const note = this.notes.get(file);
    if (!note) return;
    note.controller?.abort();
    this.#removeText(note);
  }

  track(text) {
    const { app } = this;
    const before = app.draft.text;
    if (before === text) return;
    const notes = app
      .pendingOf(app.chat)
      .map((file) => this.notes.get(file))
      .filter((note) => note?.insertion);
    if (notes.length === 0) return;
    let start = 0;
    let oldEnd = before.length;
    let newEnd = text.length;
    while (start < oldEnd && start < newEnd && before[start] === text[start]) {
      start++;
    }
    while (
      oldEnd > start &&
      newEnd > start &&
      before[oldEnd - 1] === text[newEnd - 1]
    ) {
      oldEnd--;
      newEnd--;
    }
    for (const note of notes) {
      const insertion = note.insertion;
      if (oldEnd <= insertion.start) {
        insertion.start += newEnd - oldEnd;
      } else if (start < insertion.start + insertion.text.length) {
        note.insertion = null;
        note.textEdited = true;
      }
    }
  }

  toggleFormat(index) {
    const file = this.app.pendingOf(this.app.chat)[index];
    const note = this.notes.get(file);
    if (note) {
      this.#switchFormat(note, note.mode === 'text' ? 'audio' : 'text');
    }
  }

  retry({ file, language }) {
    const note = this.notes.get(file);
    if (!note || !this.#prepare()) return false;
    this.#retryTranscript(file, note, language);
    return true;
  }

  async #finishTranscript(file, note, transcription) {
    Object.assign(note, await transcription);
    note.controller = null;
    this.app.composerView.paintPendingVoice(file, note);
  }

  #retryTranscript(file, note, language) {
    stopTranscription();
    const controller = new AbortController();
    const { signal } = controller;
    note.controller = controller;
    note.retryLanguage = false;
    note.status = 'Transcribing…';
    this.app.settings.appearance.set('dictationLanguage', language);
    this.app.composerView.paintPendingVoice(file, note);
    const transcription = withSpeech(this.app.chat, (cloud) =>
      transcribe(file, { language, signal, cloud }),
    ).then(transcriptResult, transcriptFailure);
    this.#finishTranscript(file, note, transcription);
  }

  #switchFormat(note, mode) {
    if (note.mode === mode || !note.transcript) return;
    const input = this.app.composerView.input;
    if (mode === 'audio') {
      this.#removeText(note);
    } else if (!note.textEdited) {
      const { value } = input;
      const start = value.length;
      const separator = value && !value.endsWith('\n') ? '\n' : '';
      const text = separator + note.transcript;
      if (start + text.length > input.maxLength) {
        this.app.showNotification(
          'The transcript cannot fit in this draft',
          'warning',
        );
        return;
      }
      input.setRangeText(text, start, start, 'end');
      this.app.saveDraft();
      note.insertion = { start, text };
    }
    note.mode = mode;
    this.app.renderPending();
    if (mode === 'text') input.focus();
  }

  #removeText(note) {
    if (!note.insertion) return;
    const { start, text } = note.insertion;
    note.insertion = null;
    const input = this.app.composerView.input;
    const end = start + text.length;
    if (input.value.slice(start, end) !== text) {
      note.textEdited = true;
      return;
    }
    input.setRangeText('', start, end, 'preserve');
    this.app.saveDraft();
  }
}

export { ChatSpeech };
