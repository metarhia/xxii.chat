import { createIcon } from './icons.js';
import { hasOpenFence } from './markdown.js';
import { formatKey } from './markdown-view.js';
import { canRecognize, canRecognizeTrack, canSpeak } from './speech.js';

const bindSendKey = (input, accepts, submit) => {
  input.addEventListener('keydown', (event) => {
    const isEnter = event.key === 'Enter' && !event.isComposing;
    if (!isEnter || !accepts(event)) return;
    const isCommand = event.ctrlKey || event.metaKey;
    const before = input.value.slice(0, input.selectionStart);
    if (!isCommand && hasOpenFence(before)) return;
    event.preventDefault();
    submit();
  });
};

class ChatComposer extends globalThis.HTMLElement {
  #controls = null;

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
      const button = target.closest('.remove-file');
      if (button) this.#emit('remove-file', Number(button.dataset.index));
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

  #emit(action, value) {
    this.dispatchEvent(
      new globalThis.CustomEvent('xxii-composer-action', {
        detail: { action, value },
      }),
    );
  }
}

globalThis.customElements.define('xxii-chat-composer', ChatComposer);

export { bindSendKey };
