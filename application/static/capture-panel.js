import { createField, createProgramControls } from './record-panel.js';
import { createButton, createRecordFields } from './record-panel.js';
import { paintCaptureHeader } from './record-panel.js';
import { labeled } from './view.js';

const TAG = 'xxii-capture-panel';
const SOURCES = {
  camera: 'camera',
  mic: 'mic',
  screen: 'screen or window',
  screenAudio: 'screen audio',
};

const LAYOUTS = {
  bubble: 'screen with camera bubble',
  camera: 'camera only',
  screen: 'screen only',
};

const register = () => {
  const registry = globalThis.customElements;
  if (!registry || registry.get(TAG)) return;

  class CapturePanel extends globalThis.HTMLElement {
    #connection = null;
    #summary = null;
    #note = null;
    #sources = null;
    #ready = false;

    connectedCallback() {
      this.#mount();
    }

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

    bind(handlers) {
      this.#mount();
      this.#connection?.abort();
      this.#connection = new AbortController();
      const { signal } = this.#connection;
      this.addEventListener('click', handlers.click, { signal });
      this.addEventListener('change', handlers.change, { signal });
    }

    release() {
      this.#connection?.abort();
      this.#connection = null;
      paintCaptureHeader(this, '');
      if (this.#note) {
        this.#note.textContent = '';
        this.#note.hidden = true;
      }
    }

    paintSources(state) {
      if (!this.#sources) return;
      for (const control of this.#sources) {
        Object.assign(control, state[control.dataset.source]);
      }
    }

    set summary(text) {
      if (this.#summary) this.#summary.textContent = text;
    }

    set note(text) {
      if (!this.#note) return;
      this.#note.textContent = text;
      this.#note.hidden = text === '';
    }

    #mount() {
      if (this.#ready) return;
      const doc = this.ownerDocument;
      const layout = createField({
        name: 'captureLayout',
        label: 'Layout',
        kind: 'choice',
        values: Object.keys(LAYOUTS),
        labels: LAYOUTS,
      });
      const note = doc.createElement('p');
      note.className = 'call-note capture-note';
      note.setAttribute('role', 'status');
      note.hidden = true;
      const sources = doc.createElement('div');
      sources.className = 'capture-sources';
      for (const name of Object.keys(SOURCES)) {
        const input = doc.createElement('input');
        input.type = 'checkbox';
        input.dataset.source = name;
        sources.append(labeled(input, SOURCES[name]));
      }
      const fields = createRecordFields([]);
      fields.prepend(layout);
      const summary = doc.createElement('p');
      summary.className = 'muted capture-summary';
      const text = doc.createElement('span');
      text.className = 'capture-summary-text';
      const change = createButton('capture-settings', 'change');
      change.title = 'Change in Settings > Recordings';
      summary.append(text, change);
      const controls = createProgramControls();
      this.append(...controls, sources, note, fields, summary);
      this.#summary = text;
      this.#note = note;
      this.#sources = sources.querySelectorAll('[data-source]');
      this.#ready = true;
    }
  }

  registry.define(TAG, CapturePanel);
};

register();

export { register };
