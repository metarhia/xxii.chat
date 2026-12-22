import { t } from './locale.js';
import { userName } from './names.js';
import { createIcon } from './icons.js';
import { createButton } from './record-panel.js';
import { emit } from './view.js';

const TAG = 'xxii-incoming-call';

const register = () => {
  const registry = globalThis.customElements;
  if (!registry || registry.get(TAG)) return;

  class IncomingCall extends globalThis.HTMLElement {
    #connection = null;
    #text = null;
    #note = null;

    connectedCallback() {
      this.#mount();
      this.#listen();
    }

    disconnectedCallback() {
      queueMicrotask(() => {
        if (this.isConnected) return;
        this.#connection?.abort();
        this.#connection = null;
      });
    }

    prepare(nick) {
      this.#mount();
      const name = userName(nick) || t('call.someone');
      this.#text.textContent = t('call.incoming.calling', { name });
    }

    setNotice(text) {
      if (!this.isConnected || !this.#note) return;
      this.#note.textContent = text;
      this.#note.classList.toggle('hidden', text === '');
    }

    #mount() {
      if (this.#text) return;
      const doc = this.ownerDocument;
      const text = doc.createElement('p');
      text.className = 'incoming-text';
      const note = doc.createElement('p');
      note.className = 'incoming-note hidden';
      const actions = doc.createElement('div');
      actions.className = 'incoming-actions';
      const audio = createButton('audio', t('call.incoming.audio'));
      const video = createButton('video', t('call.incoming.video'));
      audio.prepend(createIcon('phone', doc));
      video.prepend(createIcon('camera', doc));
      audio.setAttribute('aria-label', t('call.incoming.audio.aria'));
      video.setAttribute('aria-label', t('call.incoming.video.aria'));
      actions.append(
        audio,
        video,
        createButton('decline', t('call.incoming.decline')),
      );
      this.append(text, note, actions);
      this.#text = text;
      this.#note = note;
    }

    #listen() {
      if (this.#connection) return;
      this.#connection = new AbortController();
      this.addEventListener('click', this.#click, {
        signal: this.#connection.signal,
      });
    }

    #click = (event) => {
      const action = event.target.closest('[data-action]')?.dataset.action;
      if (action) emit(this, 'xxii-call-action', { action });
    };
  }

  registry.define(TAG, IncomingCall);
};

const createIncoming = (nick) => {
  register();
  const toast = document.createElement(TAG);
  toast.id = 'incoming-call';
  toast.className = 'incoming';
  toast.prepare(nick);
  return toast;
};

export { createIncoming };
