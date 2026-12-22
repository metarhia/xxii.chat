import { t } from './locale.js';
import { emit, element } from './view.js';

const STATES = {
  incoming: 'chat.request.incoming',
  outgoing: 'chat.request.outgoing',
  unconfirmed: 'chat.request.unconfirmed',
  declined: 'chat.request.declined',
  blocked: 'chat.request.blocked',
  none: 'chat.request.none',
  changed: 'chat.request.changed',
  invited: 'chat.request.invited',
  reader: 'chat.request.reader',
  removed: 'chat.request.removed',
};
const ACTIONS = {
  incoming: ['accept', 'decline', 'block'],
  blocked: ['unblock'],
  none: ['request'],
  changed: ['verify'],
  invited: ['accept', 'leave'],
  removed: ['delete'],
};

class ContactRequest extends globalThis.HTMLElement {
  #chat = '';
  #state = '';
  #detail = '';

  connectedCallback() {
    this.addEventListener('click', this.#click);
  }

  disconnectedCallback() {
    this.removeEventListener('click', this.#click);
  }

  #click = ({ target }) => {
    const button = target.closest('button');
    if (button) {
      emit(this, 'xxii-contact-request-action', button.dataset.action);
    }
  };

  paint(chat, state, detail = '') {
    this.classList.toggle('hidden', !state && !detail);
    const isSame = chat === this.#chat && state === this.#state;
    if (isSame && detail === this.#detail) return;
    this.#chat = chat;
    this.#state = state;
    this.#detail = detail;
    this.replaceChildren();
    if (state) this.append(element('p', '', t(STATES[state])));
    if (detail) this.append(element('p', 'request-detail', detail));
    for (const action of ACTIONS[state] ?? []) {
      const button = element('button', 'link-btn', t(`chat.request.${action}`));
      button.type = 'button';
      button.dataset.action = action;
      this.append(button);
    }
  }
}

globalThis.customElements.define('xxii-contact-request', ContactRequest);
