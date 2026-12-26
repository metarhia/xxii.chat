import { element, emit } from './view.js';
import { t } from './locale.js';

const NOTICES = {
  unknown: 'notice.access.unknown',
  requested: 'notice.access.requested',
  refused: 'notice.access.refused',
  withdrawn: 'notice.access.withdrawn',
};

const ACTIONS = {
  unknown: 'notice.access.ask',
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
    const key = NOTICES[state] ?? '';
    const text = key === '' ? '' : t(key);
    this.classList.toggle('hidden', text === '');
    if (state === this.#state) return;
    this.#state = state;
    this.replaceChildren();
    if (text === '') return;
    const action = element(
      'button',
      'link-btn',
      t(ACTIONS[state] ?? 'notice.access.details'),
    );
    action.type = 'button';
    this.append(element('p', '', text), action);
  }
}

globalThis.customElements.define('xxii-access-notice', AccessNotice);
