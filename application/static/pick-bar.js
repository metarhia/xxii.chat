import { emit } from './view.js';

const markup = `
<span id="pick-count" class="pick-count"></span>
<button id="pick-copy" class="link-btn" type="button">copy</button>
<button id="pick-forward" class="link-btn" type="button">
  forward
</button>
<button
  id="pick-delete"
  class="link-btn"
  type="button"
  title="Only your own messages can be deleted"
>
  delete
</button>
<button
  id="pick-close"
  class="link-btn pick-close"
  type="button"
  title="Clear the selection (Esc)"
  aria-label="Clear the selection"
>
  ✕
</button>
`;

class PickBar extends globalThis.HTMLElement {
  #count = null;
  #buttons = null;

  connectedCallback() {
    if (!this.#buttons) {
      this.innerHTML = markup;
      this.#count = this.querySelector('.pick-count');
      this.#buttons = this.querySelectorAll('button');
    }
    this.addEventListener('click', this.#click);
  }

  disconnectedCallback() {
    this.removeEventListener('click', this.#click);
  }

  #click = ({ target }) => {
    const button = target.closest('button');
    if (button) emit(this, 'xxii-pick-action', button.id.slice('pick-'.length));
  };

  paint(selection) {
    this.classList.toggle('hidden', selection === null);
    if (!selection) return;
    const { count, deletable } = selection;
    this.#count.textContent = `${count} selected`;
    const [copy, forward, remove] = this.#buttons;
    copy.disabled = forward.disabled = count === 0;
    remove.disabled = count === 0 || !deletable;
  }
}

globalThis.customElements.define('xxii-pick-bar', PickBar);
