import { createIcon, menuButton } from './icons.js';
import { findButton, findField, ScreenFind } from './screen-find.js';
import { formatNumber, t } from './locale.js';
import { fill } from './locale-view.js';
import { emit } from './view.js';

const TOOLS = [
  ['call', 'phone', 'shell.header.call'],
  ['direct-capture', 'record', 'shell.header.capture'],
  ['pins', 'pin-list', 'shell.header.pins'],
  ['members', 'people', 'shell.header.members'],
  ['pin-chat', 'pin', 'shell.header.pin'],
  ['shared-media', 'media', 'shell.header.media'],
  ['follow', 'bell', 'shell.header.follow'],
];

const toolButton = ([id, , key]) => `
  <button id="${id}-btn" class="icon-btn" type="button"
    data-action="${id}" data-t-title="${key}"
    data-t-aria="${key}"></button>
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
      data-t-title="shell.header.mine"
    ></button>
    <span id="chat-info" class="description"></span>
    <form id="topic-form" class="topic-form hidden">
      <input
        id="topic-input"
        type="text"
        maxlength="256"
        data-t-placeholder="shell.header.topic"
      />
    </form>
  </div>
  <nav id="chat-actions" class="actions" data-t-aria="shell.header.actions">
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
      fill(this);
      const doc = this.ownerDocument;
      const menu = menuButton(doc);
      menu.id = 'menu-btn';
      menu.title = t('shell.header.menu');
      this.querySelector('header').prepend(menu);
      const search = findButton(doc, t('shell.header.search'), 'search-btn');
      search.dataset.action = 'search';
      this.querySelector('#pins-btn').before(search);
      const field = findField(doc, t('shell.header.filter'), 'search-input');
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
    mine.textContent = `↩ ${formatNumber(replies)}`;
    mine.classList.toggle('hidden', replies === 0);
    const button = parts['call-btn'];
    const live = call.count !== null;
    button.title = live
      ? t('shell.header.joinCall', { count: call.count })
      : t('shell.header.call');
    button.setAttribute('aria-label', button.title);
    const count = button.querySelector('.call-count');
    count.hidden = !live;
    count.textContent = live ? String(call.count) : '';
    button.classList.toggle('hidden', call.hidden);
    button.classList.toggle('active', live);
    const pin = parts['pin-chat-btn'];
    pin.title = pinned ? t('shell.header.unpin') : t('shell.header.pin');
    pin.setAttribute('aria-label', pin.title);
    pin.setAttribute('aria-pressed', String(pinned));
    pin.classList.toggle('active', pinned);
    const following = parts['follow-btn'];
    following.hidden = follow === null;
    following.title = follow
      ? t('shell.header.unfollow')
      : t('shell.header.follow');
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
    button.title = title || t('shell.header.capture');
  }
}

globalThis.customElements.define('xxii-chat-header', ChatHeader);
