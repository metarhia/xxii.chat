import { paintCaptureHeader } from './record-panel.js';

const TAG = 'xxii-capture-panel';

const register = () => {
  const registry = globalThis.customElements;
  if (!registry || registry.get(TAG)) return;

  class CapturePanel extends globalThis.HTMLElement {
    #connection = null;

    disconnectedCallback() {
      queueMicrotask(() => {
        if (this.isConnected) return;
        this.#connection?.abort();
        this.#connection = null;
      });
    }

    get preview() {
      return this.querySelector('.record-preview');
    }

    mount(screen) {
      this.replaceChildren(screen);
    }

    bind(handlers) {
      this.#connection?.abort();
      this.#connection = new AbortController();
      const { signal } = this.#connection;
      this.addEventListener('click', handlers.click, { signal });
    }

    release() {
      this.#connection?.abort();
      this.#connection = null;
      paintCaptureHeader(this, '');
      this.replaceChildren();
    }

    set note(text) {
      const note = this.querySelector('.call-note');
      if (!note) return;
      note.textContent = text;
      note.classList.toggle('hidden', text === '');
    }
  }

  registry.define(TAG, CapturePanel);
};

register();

export { register };
