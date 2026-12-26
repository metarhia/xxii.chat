import { fill } from './locale-view.js';
import { emit, setBadge } from './view.js';

const olderMarkup = `
<button id="load-more-btn" class="link-btn load-more hidden"
  data-t="chat.scroll.older"></button>
`;

const newerMarkup = `
<button id="load-newer-btn" class="link-btn load-more hidden"
  data-t="chat.scroll.newer"></button>
`;

const jumpMarkup = `
<button
    id="jump-btn"
    class="jump hidden"
    type="button"
    data-t-title="chat.scroll.latest"
    data-t-aria="chat.scroll.latest"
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
  data-t-title="chat.scroll.back"
  data-t="chat.scroll.backLabel"
>
</button>
`;

const ACTIONS = {
  'load-more-btn': 'older',
  'load-newer-btn': 'newer',
  'jump-btn': 'latest',
  'back-pill': 'back',
};

class ChatScroll extends globalThis.HTMLElement {
  #older = null;
  #newer = null;
  #jump = null;
  #count = null;
  #back = null;

  connectedCallback() {
    if (!this.#older) this.#mount();
    this.addEventListener('click', this.#click);
  }

  #mount() {
    const list = this.querySelector('xxii-chat-timeline');
    let messages = this.querySelector('#chat-messages');
    if (!messages) {
      const timeline = this.ownerDocument.createElement('div');
      timeline.className = 'timeline';
      messages = this.ownerDocument.createElement('div');
      messages.id = 'chat-messages';
      messages.className = 'messages';
      timeline.append(messages);
      if (list) list.before(timeline);
      else this.prepend(timeline);
      if (list) messages.append(list);
    }
    messages.insertAdjacentHTML('afterbegin', olderMarkup);
    messages.insertAdjacentHTML('beforeend', newerMarkup);
    this.querySelector('.timeline').insertAdjacentHTML('beforeend', jumpMarkup);
    this.insertAdjacentHTML('beforeend', backMarkup);
    fill(this);
    this.#older = this.querySelector('#load-more-btn');
    this.#newer = this.querySelector('#load-newer-btn');
    this.#jump = this.querySelector('#jump-btn');
    this.#count = this.querySelector('#jump-count');
    this.#back = this.querySelector('#back-pill');
  }

  disconnectedCallback() {
    this.removeEventListener('click', this.#click);
  }

  #click = ({ target }) => {
    const action = ACTIONS[target.closest('button')?.id];
    if (action) emit(this, 'xxii-chat-scroll-action', action);
  };

  get messages() {
    return this.querySelector('#chat-messages');
  }

  get hasOlder() {
    return !this.#older.classList.contains('hidden');
  }

  get hasNewer() {
    return !this.#newer.classList.contains('hidden');
  }

  paintPaging({ older, newer, label }) {
    this.#older.classList.toggle('hidden', !older);
    if (this.#older.textContent !== label) this.#older.textContent = label;
    this.#newer.classList.toggle('hidden', !newer);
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
