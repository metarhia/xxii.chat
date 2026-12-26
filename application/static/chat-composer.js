import { createIcon } from './icons.js';
import { t } from './locale.js';
import { fill, sentence } from './locale-view.js';
import { hasOpenFence } from './markdown.js';
import { formatKey } from './markdown-view.js';
import { canRecognize, canRecognizeTrack, canSpeak } from './speech.js';
import { canTranscribe } from './speech.js';
import {
  stopTranscription,
  transcriptLanguagePicker,
} from './speech-controls.js';
import { withTranscript } from './speech-controls.js';
import { isVideoFile } from './video-library.js';
import {
  button,
  cloneTemplate,
  element,
  formatSize,
  resizeInput,
  emit,
} from './view.js';

const markup = `
<form id="composer" class="composer">
  <div id="reply-bar" class="reply-bar hidden">
    <button
      id="reply-target"
      data-composer-action="reply"
      class="reply-target"
      type="button"
      data-t-title="chat.composer.show"
    >
      <span class="quote-mark" aria-hidden="true">“</span>
      <span class="reply-label"
        ><span class="reply-prefix" data-t="chat.composer.replyTo"></span>
        <span class="reply-author"></span
      ></span>
      <span class="reply-text"></span>
      <span class="reply-with-quote hidden"
        data-t="chat.composer.withQuote"></span>
    </button>
    <button
      id="reply-cancel"
      data-composer-action="cancel-reply"
      class="link-btn"
      type="button"
      data-t-title="chat.composer.cancelReply"
      data-t-aria="chat.composer.cancelReply.aria"
    >
      ×
    </button>
  </div>
  <div id="pending-files" class="pending-files hidden"></div>
  <span
    id="dictation-status"
    class="dictation-status"
    role="status"
  ></span>
  <textarea
    id="message-input"
    rows="1"
    enterkeyhint="send"
    data-t-placeholder="chat.composer.placeholder"
  ></textarea>
  <div id="composer-media" class="composer-media"></div>
  <div class="composer-bar">
    <div class="composer-tools">
      <button
        id="attach-btn"
        class="link-btn"
        type="button"
        data-composer-action="attach"
        data-t="chat.composer.attach"
      ></button>
      <input id="file-input" type="file" multiple hidden />
      <button
        id="voice-note"
        data-composer-action="voice"
        class="link-btn"
        type="button"
        data-t-title="chat.composer.voice"
        data-t-aria="chat.composer.voice"
        aria-controls="composer-media"
        aria-expanded="false"
      >
        🎙
      </button>
      <button
        id="video-note"
        data-composer-action="circle"
        class="link-btn"
        type="button"
        data-t-title="chat.composer.video"
        data-t-aria="chat.composer.video"
        aria-controls="composer-media"
        aria-expanded="false"
      >
        ◉
      </button>
      <button
        id="speech-input"
        data-composer-action="dictate"
        class="link-btn speech-tool"
        type="button"
        data-t-title="chat.composer.dictate.start"
        data-t-aria="chat.composer.dictate.aria"
        aria-pressed="false"
        hidden
      ></button>
      <button
        id="speech-output"
        data-composer-action="read"
        class="link-btn speech-tool read-aloud"
        type="button"
        data-t-title="chat.composer.read"
        data-t-aria="chat.composer.read"
        aria-pressed="false"
        hidden
      ></button>
      <button
        id="mention-btn"
        data-composer-action="mention"
        class="link-btn"
        type="button"
        data-t-title="chat.composer.mention"
        data-t-aria="chat.composer.mention"
      >
        @
      </button>
      <button
        id="emoji-btn"
        class="link-btn"
        type="button"
        data-composer-action="emoji"
        data-t="chat.composer.emoji"
      ></button>
      <span id="composer-info" class="composer-info"></span>
    </div>
    <span class="shortcuts"></span>
    <button id="send-btn" class="send" type="submit"
      data-t="chat.composer.send"></button>
  </div>
</form>
`;

const pendingFileTemplate = document.createElement('template');
pendingFileTemplate.innerHTML = `
<div class="file pending-file">
  <span class="file-name"></span>
  <span class="file-size"></span>
  <button
    class="remove-file"
    type="button"
    data-t-title="chat.composer.remove"
    data-t-aria="chat.composer.remove"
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

const removeNoteButton = (index, label) => {
  const remove = button('×');
  remove.classList.add('remove-file');
  remove.dataset.index = index;
  remove.title = label;
  remove.setAttribute('aria-label', label);
  return remove;
};

class ChatComposer extends globalThis.HTMLElement {
  #controls = null;
  #pending = null;
  #lifetime = null;
  #noteViews = new WeakMap();
  #pendingState = [];

  connectedCallback() {
    if (this.#lifetime) return;
    if (!this.#controls) this.#mount();
    this.#lifetime = new AbortController();
    this.#bind(this.#lifetime.signal);
  }

  disconnectedCallback() {
    this.#lifetime?.abort();
    this.#lifetime = null;
  }

  #shortcutKey(text) {
    const key = this.ownerDocument.createElement('kbd');
    key.setAttribute('translate', 'no');
    key.textContent = text;
    return key;
  }

  #mount() {
    this.innerHTML = markup;
    fill(this);
    this.querySelector('.shortcuts').replaceChildren(
      sentence('chat.composer.shortcuts', {
        jump: this.#shortcutKey('Ctrl K'),
        select: this.#shortcutKey('↑'),
        esc: this.#shortcutKey('Esc'),
      }),
    );
    const find = (name) => this.querySelector(`#${name}`);
    const replyBar = find('reply-bar');
    this.#controls = {
      form: find('composer'),
      input: find('message-input'),
      media: find('composer-media'),
      speechInput: find('speech-input'),
      speechOutput: find('speech-output'),
      dictationStatus: find('dictation-status'),
      voiceBtn: find('voice-note'),
      videoNoteBtn: find('video-note'),
      info: find('composer-info'),
      files: find('file-input'),
      pendingList: find('pending-files'),
      replyBar,
      replyPrefix: replyBar.querySelector('.reply-prefix'),
      replyAuthor: replyBar.querySelector('.reply-author'),
      replyText: replyBar.querySelector('.reply-text'),
      replyWithQuote: replyBar.querySelector('.reply-with-quote'),
    };
    this.#setupSpeech();
  }

  get input() {
    return this.#controls.input;
  }

  get mediaHost() {
    return this.#controls.media;
  }

  get readButton() {
    return this.#controls.speechOutput;
  }

  noteButton(kind) {
    return kind === 'voice'
      ? this.#controls.voiceBtn
      : this.#controls.videoNoteBtn;
  }

  set unavailable(value) {
    this.#controls.form.classList.toggle('hidden', value);
  }

  resize() {
    resizeInput(this.input);
  }

  paint({ placeholder, maxLength, info, reply }) {
    const controls = this.#controls;
    controls.input.placeholder = placeholder;
    controls.input.maxLength = maxLength;
    controls.info.textContent = info;
    controls.replyBar.classList.toggle('hidden', !reply);
    if (!reply) return;
    controls.replyPrefix.textContent = reply.prefix;
    controls.replyAuthor.textContent = reply.author;
    controls.replyText.textContent = reply.text;
    controls.replyWithQuote.classList.toggle('hidden', !reply.hasQuote);
  }

  paintDictation(listening, status) {
    const { speechInput } = this.#controls;
    speechInput.setAttribute('aria-pressed', String(listening));
    speechInput.title = listening
      ? t('chat.composer.dictate.stop')
      : t('chat.composer.dictate.start');
    speechInput.replaceChildren(createIcon(listening ? 'stop' : 'transcript'));
    this.dictationStatus = status;
  }

  set dictationStatus(text) {
    this.#controls.dictationStatus.textContent = text;
  }

  configurePending(renderers) {
    this.#pending = renderers;
  }

  paintPending(files) {
    const { pendingList } = this.#controls;
    const state = files.map(({ file, note }) => ({
      file,
      mode: note?.mode,
      presentation: note?.data.presentation,
    }));
    const previous = this.#pendingState;
    const same =
      state.length === previous.length &&
      state.every((item, i) => {
        const row = previous[i];
        return (
          item.file === row.file &&
          item.mode === row.mode &&
          item.presentation === row.presentation
        );
      });
    if (same) return;
    stopTranscription(pendingList);
    this.#pending.forget(pendingList);
    this.#noteViews = new WeakMap();
    const rows = files.map(({ file, note }, index) => {
      if (note?.data.presentation === 'voice') {
        return this.#createPendingVoice(file, index, note);
      }
      const source = file.recording ? file.url : file;
      const transcript = this.#pending.transcriptOf(file, () => source);
      const circle = note?.data.presentation === 'circle';
      if (circle || isVideoFile(file)) {
        const row = element('div', 'pending-video');
        const player = this.#pending.createVideo(file, circle, transcript);
        row.append(
          player,
          removeNoteButton(index, t('chat.composer.removeVideo')),
        );
        return row;
      }
      const row = cloneTemplate(pendingFileTemplate, '.pending-file');
      fill(row);
      row.title = file.name;
      row.querySelector('.file-name').textContent = file.name;
      row.querySelector('.file-size').textContent = formatSize(file.size);
      const remove = row.querySelector('.remove-file');
      remove.dataset.index = index;
      if (!transcript) return row;
      remove.before(transcript.toggle);
      return withTranscript(row, transcript.output);
    });
    pendingList.replaceChildren(...rows);
    pendingList.classList.toggle('hidden', rows.length === 0);
    this.#pendingState = state;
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
    format.setAttribute('aria-label', t('chat.composer.voiceText'));
    format.setAttribute('aria-pressed', String(asText));
    format.title = asText
      ? t('chat.composer.switchAudio')
      : t('chat.composer.switchText');
    const audioLabel = element(
      'span',
      asText ? '' : 'current',
      t('chat.composer.audio'),
    );
    const textLabel = element(
      'span',
      asText ? 'current' : '',
      t('chat.composer.text'),
    );
    format.append(audioLabel, element('span', '', '/'), textLabel);
    const remove = removeNoteButton(index, t('chat.composer.removeVoice'));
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
      box.append(
        element(
          'span',
          'pending-voice-text',
          t('chat.composer.transcriptDraft'),
        ),
      );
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
      const label = t('chat.composer.voiceBoth');
      voiceBtn.title = label;
      voiceBtn.setAttribute('aria-label', label);
      voiceBtn.dataset.tTitle = 'chat.composer.voiceBoth';
      voiceBtn.dataset.tAria = 'chat.composer.voiceBoth';
    }
    voiceBtn.hidden = videoNoteBtn.hidden = !canRecord;
    speechInput.hidden = combined || !canRecognize();
    speechInput.append(createIcon('transcript'));
    speechOutput.hidden = !canSpeak();
    speechOutput.append(createIcon('speaker'));
  }

  #bind(signal) {
    const { form, input, files, pendingList } = this.#controls;
    const listen = (node, type, handler) => {
      node.addEventListener(type, handler, { signal });
    };
    listen(form, 'click', (event) => {
      if (event.defaultPrevented) return;
      const control = event.target.closest('[data-composer-action]');
      if (control) this.#act(control);
    });
    listen(form, 'submit', (event) => {
      event.preventDefault();
      this.#emit('submit');
    });
    listen(input, 'keydown', (event) => formatKey(event, input));
    bindSendKey(
      input,
      (event) => this.acceptsEnter?.(event),
      () => this.#emit('submit'),
      signal,
    );
    listen(input, 'input', () => this.#emit('draft'));
    listen(input, 'focus', () => this.#emit('focus'));
    listen(input, 'paste', ({ clipboardData }) => {
      if (clipboardData?.files.length) this.#emit('files', clipboardData.files);
    });
    listen(files, 'change', () => {
      this.#emit('files', files.files);
      files.value = '';
    });
    listen(pendingList, 'click', ({ target }) => {
      const button = target.closest('.remove-file, .pending-voice-format');
      if (!button) return;
      const action = button.matches('.remove-file')
        ? 'remove-file'
        : 'voice-format';
      this.#emit(action, Number(button.dataset.index));
    });
  }

  #act(control) {
    const { composerAction: action } = control.dataset;
    if (action === 'attach') return void this.#controls.files.click();
    if (action === 'read') {
      const { value, selectionStart, selectionEnd } = this.#controls.input;
      const selected = value.slice(selectionStart, selectionEnd);
      this.#emit(action, selected || value);
    } else {
      this.#emit(action, action === 'emoji' ? control : undefined);
    }
  }

  #emit(action, value, cancelable = false) {
    return emit(this, 'xxii-composer-action', { action, value }, cancelable);
  }
}

globalThis.customElements.define('xxii-chat-composer', ChatComposer);

export { bindSendKey };
