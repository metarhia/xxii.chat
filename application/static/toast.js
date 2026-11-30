import { emit } from './view.js';

const markup = `
<div
  id="notification"
  class="notification hidden"
  role="status"
  aria-live="polite"
></div>
<div id="undo-toast" class="notification undo-toast hidden" role="status">
  <span id="undo-text"></span>
  <span aria-hidden="true">·</span>
  <button id="undo-btn" class="link-btn" type="button">undo</button>
</div>
`;

class Toast extends globalThis.HTMLElement {
  #notice = null;
  #undo = null;
  #timer = null;

  connectedCallback() {
    if (!this.#notice) {
      this.innerHTML = markup;
      this.#notice = this.querySelector('#notification');
      this.#undo = this.querySelector('#undo-toast');
    }
    this.addEventListener('click', this.#click);
  }

  disconnectedCallback() {
    this.removeEventListener('click', this.#click);
    queueMicrotask(() => {
      if (this.isConnected) return;
      clearTimeout(this.#timer);
      this.#timer = null;
      this.#notice?.classList.add('hidden');
    });
  }

  #click = ({ target }) => {
    if (target.closest('#undo-btn')) emit(this, 'xxii-toast-undo');
  };

  show(message, type, timeout, region = null) {
    this.#notice.setAttribute('aria-live', region ? 'off' : 'polite');
    if (region) region.textContent = message;
    this.#notice.textContent = message;
    this.#notice.className = `notification ${type}`;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      this.#notice.classList.add('hidden');
    }, timeout);
  }

  set undo(text) {
    this.#undo.classList.toggle('hidden', text === null);
    if (text !== null) this.#undo.firstElementChild.textContent = text;
  }
}

globalThis.customElements.define('xxii-toast', Toast);
