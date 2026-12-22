import './recordings-library.js';
import { createIcon, menuButton } from './icons.js';
import { t } from './locale.js';
import { fill } from './locale-view.js';

const OPEN = '.app[data-view="recordings"]';

const template = document.createElement('template');
template.innerHTML = `
  <header class="settings-header">
    <h2 class="settings-title" data-t="recording.screen.title"></h2>
    <div
      class="recordings-selection"
      role="group"
      data-t-aria="recording.screen.selected"
      hidden
    >
      <button
        class="link-btn"
        type="button"
        data-selection="attach"
        data-t="recording.screen.attach"
      ></button>
      <button
        class="link-btn"
        type="button"
        data-selection="delete"
        data-t="recording.screen.deleteSelected"
      ></button>
    </div>
    <button
      id="recordings-capture"
      class="icon-btn"
      type="button"
      data-t-title="recording.screen.newCapture"
      data-t-aria="recording.screen.newCapture"
    ></button>
    <button
      id="recordings-import"
      class="icon-btn"
      type="button"
      data-t-title="recording.screen.import"
      data-t-aria="recording.screen.import"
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
      data-t-title="recording.screen.closeTitle"
      data-t-aria="recording.screen.close"
    >
      ×
    </button>
  </header>
  <xxii-recordings-library class="recordings-body"></xxii-recordings-library>
  <p class="recordings-selection-summary muted" role="status" hidden></p>
`;

class RecordingsScreen extends globalThis.HTMLElement {
  #capture = null;
  #menu = null;
  #close = null;
  #captureBusy = false;

  connectedCallback() {
    if (!this.#capture) {
      this.append(template.content.cloneNode(true));
      fill(this);
      const doc = this.ownerDocument;
      const menu = menuButton(doc);
      menu.id = 'recordings-menu';
      this.querySelector('header').prepend(menu);
      this.#capture = this.querySelector('#recordings-capture');
      this.#menu = menu;
      this.#close = this.querySelector('#recordings-close');
      this.#capture.append(createIcon('record', doc));
      this.querySelector('#recordings-import').append(
        createIcon('import', doc),
      );
      const canRecord = typeof globalThis.MediaRecorder === 'function';
      this.#capture.classList.toggle('hidden', !canRecord);
      this.#paintCapture();
    }
    this.#capture.addEventListener('click', this.#act);
    this.#menu.addEventListener('click', this.#act);
    this.#close.addEventListener('click', this.#act);
  }

  disconnectedCallback() {
    this.#capture?.removeEventListener('click', this.#act);
    this.#menu?.removeEventListener('click', this.#act);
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
    this.#capture.title = this.#captureBusy ? t('recording.screen.inCall') : '';
  }

  #act = ({ currentTarget }) => {
    let type = 'xxii-recordings-close';
    if (currentTarget === this.#capture) type = 'xxii-recordings-capture';
    if (currentTarget === this.#menu) type = 'xxii-recordings-sidebar';
    this.dispatchEvent(
      new globalThis.CustomEvent(type, { bubbles: true, composed: true }),
    );
  };
}

globalThis.customElements.define('xxii-recordings-screen', RecordingsScreen);
