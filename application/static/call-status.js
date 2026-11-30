import { TOAST_SHOW_MS } from './call-settings.js';

const markup = `<div
  id="call-announcements"
  class="visually-hidden"
  aria-live="polite"
  aria-atomic="true"
></div><div id="call-toast" hidden></div>`;

const Element = globalThis.HTMLElement ?? class {};

class CallStatus extends Element {
  #live = null;
  #toast = null;
  #timer = null;

  connectedCallback() {
    if (this.#live) return;
    this.innerHTML = markup;
    this.#live = this.querySelector('#call-announcements');
    this.#toast = this.querySelector('#call-toast');
  }

  disconnectedCallback() {
    const timer = this.#timer;
    queueMicrotask(() => {
      if (this.isConnected) return;
      clearTimeout(timer);
      if (this.#timer === timer) this.#timer = null;
      if (this.#toast) this.#toast.hidden = true;
    });
  }

  get region() {
    return this.#live;
  }

  announce(text) {
    this.#live.textContent = text;
  }

  paintToast(text, hidden) {
    this.#toast.hidden = hidden;
    this.#toast.textContent = text;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      this.#toast.hidden = true;
    }, TOAST_SHOW_MS);
  }

  hideToast() {
    clearTimeout(this.#timer);
    this.#timer = null;
    this.#toast.hidden = true;
  }
}

if (globalThis.customElements) {
  globalThis.customElements.define('xxii-call-status', CallStatus);
}
