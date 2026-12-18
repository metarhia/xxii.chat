import { createIcon, menuButton } from './icons.js';
import { findButton, findField, ScreenFind } from './screen-find.js';
import { emit } from './view.js';

const TOOLS = [
  ['call', 'phone', 'Call'],
  ['direct-capture', 'record', 'Capture'],
  ['pins', 'pin-list', 'Pin list'],
  ['members', 'people', 'Members'],
  ['pin-chat', 'pin', 'Pin'],
  ['shared-media', 'media', 'Shared media'],
  ['follow', 'bell', 'Follow'],
];

const toolButton = ([id, , label]) => `
  <button id="${id}-btn" class="icon-btn" type="button"
    data-action="${id}" title="${label}" aria-label="${label}"></button>
`;

const markup = `
<header class="topbar">
  <div class="context">
    <span id="chat-title" class="chat-title"></span>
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
  <nav id="chat-actions" class="actions" aria-label="Conversation actions">
    ${TOOLS.map(toolButton).join('')}
  </nav>
</header>
`;

const ACTIONS = {
  'menu-btn': 'sidebar',
  'chat-title': 'back',
  'mine-btn': 'mine',
  'chat-info': 'edit-topic',
  'direct-capture-btn': 'capture',
};
const SEARCH_KEEP =
  '#search-bar, #search-btn, .call-tabs-search, .message-list';

class ChatHeader extends globalThis.HTMLElement {
  #parts = null;
  #find = null;
  #connection = null;

  connectedCallback() {
    if (this.#connection) return;
    if (!this.#parts) {
      this.innerHTML = markup;
      const doc = this.ownerDocument;
      const menu = menuButton(doc);
      menu.id = 'menu-btn';
      menu.title = 'Chats (Esc)';
      this.querySelector('header').prepend(menu);
      const search = findButton(doc, 'Search', 'search-btn');
      search.dataset.action = 'search';
      this.querySelector('#pins-btn').before(search);
      const field = findField(
        doc,
        'filter messages in this chat',
        'search-input',
      );
      field.bar.id = 'search-bar';
      this.append(field.bar);
      this.#find = new ScreenFind(
        doc,
        search,
        field.bar,
        field.input,
        SEARCH_KEEP,
      );
      this.#find.onInput = (value) => this.#act('filter', value);
      this.#find.onClose = () => this.#act('close-search');
      this.#parts = Object.fromEntries(
        Array.from(this.querySelectorAll('[id]'), (part) => [part.id, part]),
      );
      for (const [id, icon] of TOOLS) {
        this.#parts[`${id}-btn`].append(createIcon(icon, doc));
      }
      this.#parts['direct-capture-btn'].classList.add('hidden');
      const count = doc.createElement('span');
      count.className = 'call-count';
      count.setAttribute('aria-hidden', 'true');
      this.#parts['call-btn'].append(count);
    }
    this.#connection = new AbortController();
    const { signal } = this.#connection;
    this.#find.connect(signal);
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
      () => this.#act('close-topic'),
      { signal },
    );
  }

  disconnectedCallback() {
    this.#connection?.abort();
    this.#connection = null;
  }

  #act(action, value) {
    emit(this, 'xxii-chat-header-action', { action, value });
  }

  get searchFocused() {
    return this.#find.focused;
  }

  get searching() {
    return this.#find.open;
  }

  set searching(open) {
    this.#find.open = open;
  }

  focusSearch() {
    this.#find.focus();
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

  paint({
    chat,
    title,
    info,
    article,
    editable,
    replies,
    call,
    pinned,
    follow,
  }) {
    const parts = this.#parts;
    parts['chat-actions'].hidden = chat === '';
    parts['chat-title'].textContent = title;
    parts['chat-title'].classList.toggle('crumb', article);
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
    const following = parts['follow-btn'];
    following.hidden = follow === null;
    following.title = follow ? 'Stop following' : 'Follow';
    following.setAttribute('aria-label', following.title);
    following.setAttribute('aria-pressed', String(Boolean(follow)));
    following.classList.toggle('active', Boolean(follow));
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
