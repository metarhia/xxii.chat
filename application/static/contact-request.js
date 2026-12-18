import { emit, element } from './view.js';

const STATES = {
  incoming: 'This contact wants to start a conversation.',
  outgoing: 'Waiting for this contact to accept your request.',
  unconfirmed:
    'Your acceptance hasn’t been confirmed by the other server. ' +
    'If this continues, exchange a new invitation.',
  declined: 'The contact request was declined.',
  blocked: 'You blocked this contact.',
  none: 'Send a contact request to start a conversation.',
  changed:
    'This contact changed identity. Verify them before trusting new messages.',
  invited: 'Accept this group to see its messages.',
  reader: 'You are a reader here. Owners and admins can let you write.',
  removed: 'You are no longer a member. Writing here is over.',
};
const ACTIONS = {
  incoming: ['Accept', 'Decline', 'Block'],
  blocked: ['Unblock'],
  none: ['Request'],
  changed: ['Verify'],
  invited: ['Accept', 'Leave'],
  removed: ['Delete'],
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
    if (state) this.append(element('p', '', STATES[state]));
    if (detail) this.append(element('p', 'request-detail', detail));
    for (const label of ACTIONS[state] ?? []) {
      const button = element('button', 'link-btn', label);
      button.type = 'button';
      button.dataset.action = label.toLowerCase();
      this.append(button);
    }
  }
}

globalThis.customElements.define('xxii-contact-request', ContactRequest);
