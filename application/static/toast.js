import { emit } from './view.js';
import { fill } from './locale-view.js';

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
  <button id="undo-btn" class="link-btn" type="button"
    data-t="shell.toast.undo"></button>
</div>
<div
  id="pinned-toast"
  class="notification warning undo-toast stale-notice hidden"
  role="status"
>
  <span id="pinned-text"></span>
  <button id="pinned-btn" class="link-btn" type="button"
    data-t="shell.toast.dismiss"></button>
</div>
`;

class Toast extends globalThis.HTMLElement {
  #notice = null;
  #undo = null;
  #pinned = null;
  #timer = null;

  connectedCallback() {
    if (!this.#notice) {
      this.innerHTML = markup;
      fill(this);
      this.#notice = this.querySelector('#notification');
      this.#undo = this.querySelector('#undo-toast');
      this.#pinned = this.querySelector('#pinned-toast');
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
    if (target.closest('#pinned-btn')) emit(this, 'xxii-toast-dismiss');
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

  pin(text) {
    this.#pinned.firstElementChild.textContent = text;
    this.#pinned.classList.remove('hidden');
  }

  unpin() {
    this.#pinned.classList.add('hidden');
  }

  set undo(text) {
    this.#undo.classList.toggle('hidden', text === null);
    if (text !== null) this.#undo.firstElementChild.textContent = text;
  }
}

globalThis.customElements.define('xxii-toast', Toast);
