import { emit } from './view.js';

const markup = `
<header class="topbar">
  <button
    id="menu-btn"
    class="link-btn menu-btn"
    title="Chats (Esc)"
    aria-label="Chats"
  >
    ≡
  </button>
  <div class="context">
    <button
      id="back-btn"
      class="link-btn back-btn hidden"
      type="button"
      title="Back to chat (Esc)"
      aria-label="Back to chat"
    >
      ‹
    </button>
    <span id="chat-title" class="chat-title">!general</span>
    <button
      id="mine-btn"
      class="link-btn mine hidden"
      type="button"
      data-action="mine"
      title="Next unread reply to you"
    ></button>
    <span id="chat-info" class="description"></span>
    <form id="topic-form" class="topic-form hidden">
      <input
        id="topic-input"
        type="text"
        maxlength="256"
        placeholder="description, Enter to save"
      />
    </form>
  </div>
  <nav class="actions">
    <button
      id="call-btn"
      class="link-btn"
      type="button"
      data-action="call"
    >
      call
    </button>
    <button id="direct-capture-btn" class="link-btn hidden" type="button">
      capture
    </button>
    <button id="search-btn" class="link-btn">Search</button>
    <button id="pins-btn" class="link-btn">Pin list</button>
    <button id="members-btn" class="link-btn">Members</button>
    <button
      id="chat-menu-btn"
      class="link-btn"
      type="button"
      aria-haspopup="menu"
      aria-expanded="false"
      title="Chat actions"
      aria-label="Chat actions"
    >
      ⋯
    </button>
  </nav>
</header>
<div id="search-bar" class="search hidden">
  <input
    id="search-input"
    type="search"
    placeholder="filter messages in this chat"
  />
</div>
`;

const ACTIONS = {
  'menu-btn': 'sidebar',
  'back-btn': 'back',
  'chat-title': 'back',
  'mine-btn': 'mine',
  'chat-info': 'edit-topic',
  'call-btn': 'call',
  'direct-capture-btn': 'capture',
  'search-btn': 'search',
  'pins-btn': 'pins',
  'members-btn': 'members',
  'chat-menu-btn': 'menu',
};
const SEARCH_KEEP =
  '#search-bar, #search-btn, .call-tabs-search, .message-list';

class ChatHeader extends globalThis.HTMLElement {
  #parts = null;
  #connection = null;
  #searchPointer = false;

  connectedCallback() {
    if (this.#connection) return;
    if (!this.#parts) {
      this.innerHTML = markup;
      const names = [
        ...Object.keys(ACTIONS),
        'topic-form',
        'topic-input',
        'search-bar',
        'search-input',
      ];
      this.#parts = Object.fromEntries(
        names.map((name) => [name, this.querySelector(`#${name}`)]),
      );
    }
    this.#connection = new AbortController();
    const { signal } = this.#connection;
    const parts = this.#parts;
    this.addEventListener(
      'click',
      ({ target }) => {
        const control = target.closest('[id]');
        const action = ACTIONS[control?.id];
        if (action) this.#act(action, control);
      },
      { signal },
    );
    parts['topic-form'].addEventListener(
      'submit',
      (event) => {
        event.preventDefault();
        this.#act('save-topic', parts['topic-input'].value.trim());
      },
      { signal },
    );
    parts['topic-input'].addEventListener(
      'blur',
      () => {
        this.topic = null;
      },
      { signal },
    );
    parts['search-input'].addEventListener(
      'input',
      ({ target }) => {
        this.#act('filter', target.value.trim().toLowerCase());
      },
      { signal },
    );
    parts['search-bar'].addEventListener('focusout', this.#searchBlur, {
      signal,
    });
    this.ownerDocument.addEventListener(
      'pointerdown',
      ({ target }) => {
        this.#searchPointer = target.closest(SEARCH_KEEP) !== null;
      },
      { signal, capture: true },
    );
    this.ownerDocument.addEventListener(
      'keydown',
      (event) => {
        if (!event.isComposing && !event.target.closest?.('dialog')) {
          this.#searchPointer = false;
        }
      },
      { signal },
    );
  }

  disconnectedCallback() {
    this.#connection?.abort();
    this.#connection = null;
    this.#searchPointer = false;
  }

  #act(action, value) {
    emit(this, 'xxii-chat-header-action', { action, value });
  }

  #searchBlur = ({ relatedTarget }) => {
    const isPointer = this.#searchPointer;
    this.#searchPointer = false;
    if (relatedTarget) {
      if (!relatedTarget.closest(SEARCH_KEEP)) this.#act('close-search');
    } else if (!isPointer) {
      queueMicrotask(() => {
        if (this.isConnected && !this.searchFocused) this.#act('close-search');
      });
    }
  };

  get searchFocused() {
    return this.ownerDocument.activeElement === this.#parts['search-input'];
  }

  get searching() {
    return !this.#parts['search-bar'].classList.contains('hidden');
  }

  set searching(open) {
    const {
      'search-bar': bar,
      'search-btn': button,
      'search-input': input,
    } = this.#parts;
    bar.classList.toggle('hidden', !open);
    button.classList.toggle('active', open);
    button.setAttribute('aria-pressed', String(open));
    if (!open) input.value = '';
  }

  focusSearch() {
    this.#parts['search-input'].focus();
  }

  get editingTopic() {
    return !this.#parts['topic-form'].classList.contains('hidden');
  }

  set topic(value) {
    const {
      'topic-form': form,
      'topic-input': input,
      'chat-info': info,
    } = this.#parts;
    const open = value !== null;
    info.classList.toggle('hidden', open);
    form.classList.toggle('hidden', !open);
    if (!open) return;
    input.value = value;
    input.focus();
  }

  set panel(name) {
    this.#parts['pins-btn'].classList.toggle('active', name === 'pins');
    this.#parts['members-btn'].classList.toggle('active', name === 'members');
  }

  paint({ chat, title, info, article, editable, replies, call }) {
    const parts = this.#parts;
    parts['chat-title'].textContent = title;
    parts['chat-title'].classList.toggle('crumb', article);
    parts['back-btn'].classList.toggle('hidden', !article);
    parts['chat-info'].textContent = info;
    parts['chat-info'].classList.toggle('editable', editable);
    const mine = parts['mine-btn'];
    mine.dataset.chat = chat;
    mine.textContent = `↩ ${replies}`;
    mine.classList.toggle('hidden', replies === 0);
    const button = parts['call-btn'];
    button.textContent = call.count === null ? 'call' : `join · ${call.count}`;
    button.classList.toggle('hidden', call.hidden);
    button.classList.toggle('active', call.count !== null);
  }

  paintCapture({ hidden, active, disabled, title }) {
    const button = this.#parts['direct-capture-btn'];
    button.classList.toggle('hidden', hidden);
    button.classList.toggle('active', active);
    button.disabled = disabled;
    button.title = title;
  }
}

globalThis.customElements.define('xxii-chat-header', ChatHeader);
