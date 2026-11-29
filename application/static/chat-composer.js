import { createIcon } from './icons.js';
import { hasOpenFence } from './markdown.js';
import { formatKey } from './markdown-view.js';
import { canRecognize, canRecognizeTrack, canSpeak } from './speech.js';
import { canTranscribe } from './speech.js';
import {
  stopTranscription,
  transcriptLanguagePicker,
} from './speech-controls.js';
import { withTranscript } from './speech-controls.js';
import { button, cloneTemplate, element, formatSize } from './view.js';

const pendingFileTemplate = document.createElement('template');
pendingFileTemplate.innerHTML = `
<div class="file pending-file">
  <span class="file-name"></span>
  <span class="file-size"></span>
  <button
    class="remove-file"
    type="button"
    title="Remove"
    aria-label="Remove"
  >
    ×
  </button>
</div>
`;

const bindSendKey = (input, accepts, submit, signal) => {
  input.addEventListener(
    'keydown',
    (event) => {
      const isEnter = event.key === 'Enter' && !event.isComposing;
      if (!isEnter || !accepts(event)) return;
      const isCommand = event.ctrlKey || event.metaKey;
      const before = input.value.slice(0, input.selectionStart);
      if (!isCommand && hasOpenFence(before)) return;
      event.preventDefault();
      submit();
    },
    { signal },
  );
};

class ChatComposer extends globalThis.HTMLElement {
  #controls = null;
  #pending = null;
  #noteViews = new WeakMap();

  get controls() {
    return this.#controls;
  }

  connectedCallback() {
    if (this.#controls) return;
    const byId = (id) => this.querySelector(`#${id}`);
    const replyBar = byId('reply-bar');
    this.#controls = {
      form: byId('composer'),
      input: byId('message-input'),
      media: byId('composer-media'),
      speechInput: byId('speech-input'),
      speechOutput: byId('speech-output'),
      dictationStatus: byId('dictation-status'),
      voiceBtn: byId('voice-note'),
      videoNoteBtn: byId('video-note'),
      mentionBtn: byId('mention-btn'),
      emojiBtn: byId('emoji-btn'),
      info: byId('composer-info'),
      files: byId('file-input'),
      pendingList: byId('pending-files'),
      replyBar,
      replyTarget: byId('reply-target'),
      replyPrefix: replyBar.querySelector('.reply-prefix'),
      replyAuthor: replyBar.querySelector('.reply-author'),
      replyText: replyBar.querySelector('.reply-text'),
      replyWithQuote: replyBar.querySelector('.reply-with-quote'),
    };
    this.#setupSpeech();
    this.#bind();
  }

  configurePending(renderers) {
    this.#pending = renderers;
  }

  paintPending(files) {
    const { pendingList } = this.#controls;
    stopTranscription(pendingList);
    this.#pending.forget(pendingList);
    this.#noteViews = new WeakMap();
    const rows = files.map(({ file, note }, index) => {
      if (note?.data.presentation === 'voice') {
        return this.#createPendingVoice(file, index, note);
      }
      const row = cloneTemplate(pendingFileTemplate, '.pending-file');
      row.title = file.name;
      row.querySelector('.file-name').textContent = file.name;
      row.querySelector('.file-size').textContent = formatSize(file.size);
      const remove = row.querySelector('.remove-file');
      remove.dataset.index = index;
      const transcript = this.#pending.transcriptOf(file, () => file);
      if (!transcript) return row;
      remove.before(transcript.toggle);
      return withTranscript(row, transcript.output);
    });
    pendingList.replaceChildren(...rows);
    pendingList.classList.toggle('hidden', rows.length === 0);
  }

  paintPendingVoice(file, note) {
    this.#noteViews.get(file)?.(note);
  }

  #createPendingVoice(file, index, note) {
    const box = element('div', 'pending-voice');
    const tools = element('div', 'pending-voice-tools');
    const asText = note.mode === 'text';
    const format = button('');
    format.dataset.index = index;
    format.classList.add('pending-voice-format');
    format.setAttribute('aria-label', 'Send voice recording as text');
    format.setAttribute('aria-pressed', String(asText));
    format.title = asText ? 'Switch to audio' : 'Switch to text';
    const audioLabel = element('span', asText ? '' : 'current', 'Audio');
    const textLabel = element('span', asText ? 'current' : '', 'Text');
    format.append(audioLabel, element('span', '', '/'), textLabel);
    const remove = button('×');
    remove.classList.add('remove-file');
    remove.dataset.index = index;
    remove.title = 'Remove voice recording';
    remove.setAttribute('aria-label', remove.title);
    tools.append(format, remove);
    const status = element('span', 'pending-voice-status muted');
    status.setAttribute('role', 'status');
    status.tabIndex = -1;
    let picker;
    const paint = (note) => {
      format.hidden = !note.transcript;
      status.textContent = note.status;
      if (note.retryLanguage && !picker && canTranscribe()) {
        picker = transcriptLanguagePicker((language) => {
          if (this.#emit('retry-voice', { file, language }, true)) {
            status.focus({ preventScroll: true });
          }
        });
        box.append(picker);
      }
      if (picker) picker.hidden = !note.retryLanguage;
    };
    const audio = { name: file.name, mime: file.type, ...note.data };
    if (note.mode === 'audio') {
      box.append(this.#pending.createNote(audio, () => file));
    } else {
      box.append(element('span', 'pending-voice-text', 'Transcript in draft'));
    }
    box.append(tools, status);
    this.#noteViews.set(file, paint);
    paint(note);
    return box;
  }

  #setupSpeech() {
    const { voiceBtn, videoNoteBtn, speechInput, speechOutput } =
      this.#controls;
    const canRecord = typeof MediaRecorder === 'function';
    const combined = canRecord && canRecognizeTrack();
    if (combined) {
      const label = 'Record and transcribe voice message';
      voiceBtn.title = label;
      voiceBtn.setAttribute('aria-label', label);
    }
    voiceBtn.hidden = videoNoteBtn.hidden = !canRecord;
    speechInput.hidden = combined || !canRecognize();
    speechInput.append(createIcon('transcript'));
    speechOutput.hidden = !canSpeak();
    speechOutput.append(createIcon('speaker'));
  }

  #bind() {
    const { form, input, files, pendingList } = this.#controls;
    for (const button of form.querySelectorAll('[data-composer-action]')) {
      button.onclick = () => this.#act(button.dataset.composerAction);
    }
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      this.#emit('submit');
    });
    input.addEventListener('keydown', (event) => formatKey(event, input));
    bindSendKey(
      input,
      (event) => this.acceptsEnter?.(event),
      () => this.#emit('submit'),
    );
    input.addEventListener('input', () => this.#emit('draft'));
    input.addEventListener('focus', () => this.#emit('focus'));
    input.addEventListener('paste', ({ clipboardData }) => {
      if (clipboardData?.files.length) this.#emit('files', clipboardData.files);
    });
    files.addEventListener('change', () => {
      this.#emit('files', files.files);
      files.value = '';
    });
    pendingList.addEventListener('click', ({ target }) => {
      const button = target.closest('.remove-file, .pending-voice-format');
      if (!button) return;
      const action = button.matches('.remove-file')
        ? 'remove-file'
        : 'voice-format';
      this.#emit(action, Number(button.dataset.index));
    });
  }

  #act(action) {
    if (action === 'attach') return void this.#controls.files.click();
    if (action === 'read') {
      const { value, selectionStart, selectionEnd } = this.#controls.input;
      const selected = value.slice(selectionStart, selectionEnd);
      this.#emit(action, selected || value);
    } else {
      this.#emit(action);
    }
  }

  #emit(action, value, cancelable = false) {
    return this.dispatchEvent(
      new globalThis.CustomEvent('xxii-composer-action', {
        detail: { action, value },
        bubbles: true,
        composed: true,
        cancelable,
      }),
    );
  }
}

globalThis.customElements.define('xxii-chat-composer', ChatComposer);

export { bindSendKey };
