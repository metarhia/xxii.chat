import './recordings-library.js';
import { createIcon } from './icons.js';

const IN_CALL_TITLE = 'Use the record control in your call';
const OPEN = '.app[data-view="recordings"]';

const template = document.createElement('template');
template.innerHTML = `
  <header class="settings-header">
    <button
      id="recordings-back"
      class="link-btn settings-back"
      type="button"
      title="Close recordings"
      aria-label="Close recordings"
    >
      ‹
    </button>
    <h2 class="settings-title">Recordings</h2>
    <div
      class="recordings-selection"
      role="group"
      aria-label="Selected recordings"
      hidden
    >
      <button class="link-btn" type="button" data-selection="attach">
        Attach to chat
      </button>
      <button class="link-btn" type="button" data-selection="delete">
        Delete selected
      </button>
    </div>
    <button
      id="recordings-capture"
      class="icon-btn"
      type="button"
      title="New capture"
      aria-label="New capture"
    ></button>
    <button
      id="recordings-import"
      class="icon-btn"
      type="button"
      title="Import recordings"
      aria-label="Import recordings"
    ></button>
    <input
      id="recordings-files"
      type="file"
      accept="video/*,audio/mp4,.m4a,.m4v"
      multiple
      hidden
    />
    <button
      id="recordings-close"
      class="link-btn recordings-close"
      type="button"
      title="Close recordings (Esc)"
      aria-label="Close recordings"
    >
      ×
    </button>
  </header>
  <xxii-recordings-library class="recordings-body"></xxii-recordings-library>
  <p class="recordings-selection-summary muted" role="status" hidden></p>
`;

class RecordingsScreen extends globalThis.HTMLElement {
  #capture = null;
  #back = null;
  #close = null;
  #captureBusy = false;

  connectedCallback() {
    if (!this.#capture) {
      this.append(template.content.cloneNode(true));
      this.#capture = this.querySelector('#recordings-capture');
      this.#back = this.querySelector('#recordings-back');
      this.#close = this.querySelector('#recordings-close');
      const doc = this.ownerDocument;
      this.#capture.append(createIcon('record', doc));
      this.querySelector('#recordings-import').append(
        createIcon('import', doc),
      );
      const canRecord = typeof globalThis.MediaRecorder === 'function';
      this.#capture.classList.toggle('hidden', !canRecord);
      this.#paintCapture();
    }
    this.#capture.addEventListener('click', this.#act);
    this.#back.addEventListener('click', this.#act);
    this.#close.addEventListener('click', this.#act);
  }

  disconnectedCallback() {
    this.#capture?.removeEventListener('click', this.#act);
    this.#back?.removeEventListener('click', this.#act);
    this.#close?.removeEventListener('click', this.#act);
  }

  get isOpen() {
    return this.closest(OPEN) !== null;
  }

  set captureBusy(isBusy) {
    this.#captureBusy = isBusy;
    this.#paintCapture();
  }

  #paintCapture() {
    if (!this.#capture) return;
    this.#capture.disabled = this.#captureBusy;
    this.#capture.title = this.#captureBusy ? IN_CALL_TITLE : '';
  }

  #act = ({ currentTarget }) => {
    const type =
      currentTarget === this.#capture
        ? 'xxii-recordings-capture'
        : 'xxii-recordings-close';
    this.dispatchEvent(
      new globalThis.CustomEvent(type, { bubbles: true, composed: true }),
    );
  };
}

globalThis.customElements.define('xxii-recordings-screen', RecordingsScreen);
