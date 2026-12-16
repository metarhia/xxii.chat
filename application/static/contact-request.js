import { emit, element } from './view.js';

const STATES = {
  incoming: 'This contact wants to start a conversation.',
  outgoing: 'Waiting for this contact to accept your request.',
  declined: 'The contact request was declined.',
  blocked: 'You blocked this contact.',
  none: 'Send a contact request to start a conversation.',
  changed:
    'This contact changed identity. Verify them before trusting new messages.',
};
const ACTIONS = {
  incoming: ['Accept', 'Decline', 'Block'],
  blocked: ['Unblock'],
  none: ['Request'],
  changed: ['Verify'],
};

class ContactRequest extends globalThis.HTMLElement {
  #chat = '';
  #state = '';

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

  paint(chat, state) {
    this.classList.toggle('hidden', !state);
    if (chat === this.#chat && state === this.#state) return;
    this.#chat = chat;
    this.#state = state;
    this.replaceChildren();
    if (!state) return;
    this.append(element('p', '', STATES[state]));
    for (const label of ACTIONS[state] ?? []) {
      const button = element('button', 'link-btn', label);
      button.type = 'button';
      button.dataset.action = label.toLowerCase();
      this.append(button);
    }
  }
}

globalThis.customElements.define('xxii-contact-request', ContactRequest);
