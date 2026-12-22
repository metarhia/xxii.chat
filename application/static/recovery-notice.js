import { element, emit } from './view.js';
import { t } from './locale.js';

const TEXTS = {
  recovery: 'notice.recovery.missing',
  removed: 'notice.recovery.removed',
};

const BUTTONS = {
  recovery: [
    ['notice.recovery.setup', 'setup'],
    ['notice.recovery.later', 'later'],
  ],
  removed: [['notice.recovery.details', 'setup']],
};

const button = (key, action) => {
  const node = element('button', 'link-btn', t(key));
  node.type = 'button';
  node.dataset.action = action;
  return node;
};

class RecoveryNotice extends globalThis.HTMLElement {
  #state = '';

  connectedCallback() {
    this.addEventListener('click', this.#click);
  }

  disconnectedCallback() {
    this.removeEventListener('click', this.#click);
  }

  #click = ({ target }) => {
    const action = target.closest('button')?.dataset.action;
    if (action) emit(this, `xxii-recovery-${action}`);
  };

  paint(state) {
    this.classList.toggle('hidden', state === '');
    if (state === this.#state) return;
    this.#state = state;
    this.replaceChildren();
    if (state === '') return;
    const buttons = BUTTONS[state].map((args) => button(...args));
    this.append(element('p', '', t(TEXTS[state])), ...buttons);
  }
}

globalThis.customElements.define('xxii-recovery-notice', RecoveryNotice);
