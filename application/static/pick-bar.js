import { t } from './locale.js';
import { fill } from './locale-view.js';
import { emit } from './view.js';

const markup = `
<span id="pick-count" class="pick-count"></span>
<button id="pick-copy" class="link-btn" type="button"
  data-t="chat.pick.copy"></button>
<button id="pick-forward" class="link-btn" type="button"
  data-t="chat.pick.forward"></button>
<button
  id="pick-delete"
  class="link-btn"
  type="button"
  data-t="chat.pick.delete"
  data-t-title="chat.pick.delete.hint"
>
</button>
<button
  id="pick-close"
  class="link-btn pick-close"
  type="button"
  data-t-title="chat.pick.close"
  data-t-aria="chat.pick.close.aria"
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
      fill(this);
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
    this.#count.textContent = t('chat.pick.count', { count });
    const [copy, forward, remove] = this.#buttons;
    copy.disabled = forward.disabled = count === 0;
    remove.disabled = count === 0 || !deletable;
  }
}

globalThis.customElements.define('xxii-pick-bar', PickBar);
