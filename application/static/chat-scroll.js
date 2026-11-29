import { emit, setBadge } from './view.js';

const olderMarkup = `
<button id="load-more-btn" class="link-btn load-more hidden">
  load older messages
</button>
`;

const jumpMarkup = `
<button
    id="jump-btn"
    class="jump hidden"
    type="button"
    title="Jump to latest"
    aria-label="Jump to latest"
  >
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 3v10M3 8l5 5 5-5" />
    </svg>
    <span id="jump-count" class="jump-count hidden"></span>
  </button>
`;

const backMarkup = `
<button
  id="back-pill"
  class="jump back hidden"
  type="button"
  title="Back to the reply"
>
  ↓ back
</button>
`;

const ACTIONS = {
  'load-more-btn': 'older',
  'jump-btn': 'latest',
  'back-pill': 'back',
};

class ChatScroll extends globalThis.HTMLElement {
  #older = null;
  #jump = null;
  #count = null;
  #back = null;

  connectedCallback() {
    if (!this.#older) {
      this.querySelector('.messages').insertAdjacentHTML(
        'afterbegin',
        olderMarkup,
      );
      this.querySelector('.timeline').insertAdjacentHTML(
        'beforeend',
        jumpMarkup,
      );
      this.insertAdjacentHTML('beforeend', backMarkup);
      this.#older = this.querySelector('#load-more-btn');
      this.#jump = this.querySelector('#jump-btn');
      this.#count = this.querySelector('#jump-count');
      this.#back = this.querySelector('#back-pill');
    }
    this.addEventListener('click', this.#click);
  }

  disconnectedCallback() {
    this.removeEventListener('click', this.#click);
  }

  #click = ({ target }) => {
    const action = ACTIONS[target.closest('button')?.id];
    if (action) emit(this, 'xxii-chat-scroll-action', action);
  };

  get hasOlder() {
    return !this.#older.classList.contains('hidden');
  }

  set hasOlder(value) {
    this.#older.classList.toggle('hidden', !value);
  }

  set hasBack(value) {
    this.#back.classList.toggle('hidden', !value);
  }

  paintJump(visible, count) {
    this.#jump.classList.toggle('hidden', !visible);
    setBadge(this.#count, count);
  }
}

globalThis.customElements.define('xxii-chat-scroll', ChatScroll);
