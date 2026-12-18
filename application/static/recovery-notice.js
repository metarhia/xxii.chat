import { element, emit } from './view.js';

const TEXTS = {
  recovery:
    'Without a recovery code, losing this device loses this account ' +
    'and its closed chats for good.',
  removed: 'This device was removed from the account and gets nothing new.',
};

const BUTTONS = {
  recovery: [
    ['Set up recovery', 'setup'],
    ['Later', 'later'],
  ],
  removed: [['Details', 'setup']],
};

const button = (label, action) => {
  const node = element('button', 'link-btn', label);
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
    this.append(element('p', '', TEXTS[state]), ...buttons);
  }
}

globalThis.customElements.define('xxii-recovery-notice', RecoveryNotice);
