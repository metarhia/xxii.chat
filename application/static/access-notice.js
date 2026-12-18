import { element, emit } from './view.js';

const NOTICES = {
  unknown: 'This node has not accepted your account yet.',
  requested: 'Your request for access waits for an administrator.',
  refused: 'This node refused your request for access.',
  withdrawn: 'This node no longer serves your account.',
};

const ACTIONS = {
  unknown: 'Ask for access',
};

class AccessNotice extends globalThis.HTMLElement {
  #state = '';

  connectedCallback() {
    this.addEventListener('click', this.#click);
  }

  disconnectedCallback() {
    this.removeEventListener('click', this.#click);
  }

  #click = ({ target }) => {
    if (target.closest('button')) emit(this, 'xxii-access-open');
  };

  paint(state) {
    const text = NOTICES[state] ?? '';
    this.classList.toggle('hidden', text === '');
    if (state === this.#state) return;
    this.#state = state;
    this.replaceChildren();
    if (text === '') return;
    const action = element('button', 'link-btn', ACTIONS[state] ?? 'Details');
    action.type = 'button';
    this.append(element('p', '', text), action);
  }
}

globalThis.customElements.define('xxii-access-notice', AccessNotice);
