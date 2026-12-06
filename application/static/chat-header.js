import { createIcon } from './icons.js';
import { emit } from './view.js';

const TOOLS = [
  ['call', 'phone', 'Call'],
  ['direct-capture', 'record', 'Capture'],
  ['search', 'search', 'Search'],
  ['pins', 'pin-list', 'Pin list'],
  ['members', 'people', 'Members'],
  ['pin-chat', 'pin', 'Pin'],
  ['shared-media', 'media', 'Shared media'],
  ['sync-settings', 'sync', 'Sync settings'],
];

const toolButton = ([id, , label]) => `
  <button id="${id}-btn" class="icon-btn" type="button"
    data-action="${id}" title="${label}" aria-label="${label}"></button>
`;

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
  <nav class="actions" aria-label="Conversation actions">
    ${TOOLS.map(toolButton).join('')}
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
  'direct-capture-btn': 'capture',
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
      this.#parts = Object.fromEntries(
        Array.from(this.querySelectorAll('[id]'), (part) => [part.id, part]),
      );
      for (const [id, icon] of TOOLS) {
        this.#parts[`${id}-btn`].append(createIcon(icon, this.ownerDocument));
      }
      this.#parts['direct-capture-btn'].classList.add('hidden');
      const count = this.ownerDocument.createElement('span');
      count.className = 'call-count';
      count.setAttribute('aria-hidden', 'true');
      this.#parts['call-btn'].append(count);
      this.#parts['search-btn'].setAttribute('aria-pressed', 'false');
    }
    this.#connection = new AbortController();
    const { signal } = this.#connection;
    const parts = this.#parts;
    this.addEventListener(
      'click',
      ({ target }) => {
        const control = target.closest('[id]');
        const action = ACTIONS[control?.id] ?? control?.dataset.action;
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
    for (const panel of ['pins', 'members']) {
      const button = this.#parts[`${panel}-btn`];
      button.classList.toggle('active', name === panel);
      button.setAttribute('aria-pressed', String(name === panel));
    }
  }

  paint({ chat, title, info, article, editable, replies, call, pinned, sync }) {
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
    const live = call.count !== null;
    button.title = live ? `Join call · ${call.count}` : 'Call';
    button.setAttribute('aria-label', button.title);
    const count = button.querySelector('.call-count');
    count.hidden = !live;
    count.textContent = live ? String(call.count) : '';
    button.classList.toggle('hidden', call.hidden);
    button.classList.toggle('active', live);
    const pin = parts['pin-chat-btn'];
    pin.title = pinned ? 'Unpin' : 'Pin';
    pin.setAttribute('aria-label', pin.title);
    pin.setAttribute('aria-pressed', String(pinned));
    pin.classList.toggle('active', pinned);
    parts['sync-settings-btn'].hidden = !sync;
  }

  paintCapture({ hidden, active, disabled, title }) {
    const button = this.#parts['direct-capture-btn'];
    button.setAttribute('aria-pressed', String(active));
    button.classList.toggle('hidden', hidden);
    button.classList.toggle('active', active);
    button.disabled = disabled;
    button.title = title || 'Capture';
  }
}

globalThis.customElements.define('xxii-chat-header', ChatHeader);
