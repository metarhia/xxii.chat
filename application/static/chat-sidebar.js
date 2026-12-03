import { showPhoto } from './avatar.js';
import { createIcon } from './icons.js';
import {
  cloneTemplate,
  element,
  emit,
  setBadge,
  syncChildren,
} from './view.js';

const VISIBLE_ITEMS = 10;
const SECTIONS = ['contact', 'feed', 'chat'];

const markup = `
<header class="brand">
  <img class="logo" src="/icon.svg" alt="Metarhia" />
  <h1>xxii.chat</h1>
</header>

<div class="sidebar-scroll">
  <section class="section">
    <h3>CONTACTS</h3>
    <ul id="contact-list" class="list"></ul>
    <button type="button" class="sidebar-action hidden" data-show="contact"
      aria-controls="contact-list" aria-expanded="false"></button>
    <p id="contacts-empty" class="hint">
      Peers appear here when they come online
    </p>
    <button id="contact-invite" class="sidebar-action" type="button">
      + Invite contact
    </button>
  </section>

  <section class="section">
    <h3>FEEDS</h3>
    <ul id="feed-list" class="list"></ul>
    <button type="button" class="sidebar-action hidden" data-show="feed"
      aria-controls="feed-list" aria-expanded="false"></button>
    <button type="button" class="sidebar-action" data-hosted="feed">
      Browse feeds
    </button>
    <form id="feed-form" class="inline-form">
      <input
        id="feed-name-input"
        type="text"
        maxlength="64"
        placeholder="+ new feed"
      />
    </form>
  </section>

  <section class="section">
    <h3 class="small">CHATS</h3>
    <ul id="chat-list" class="list"></ul>
    <button type="button" class="sidebar-action hidden" data-show="chat"
      aria-controls="chat-list" aria-expanded="false"></button>
    <button type="button" class="sidebar-action" data-hosted="chat">
      Browse chats
    </button>
    <form id="chat-form" class="inline-form">
      <input
        id="chat-name-input"
        type="text"
        maxlength="64"
        placeholder="+ new chat"
      />
    </form>
  </section>

  <section class="section">
    <h3 class="small">COLLECTIONS</h3>
    <ul id="collection-list" class="list"></ul>
  </section>

  <xxii-settings-nav></xxii-settings-nav>
</div>

<xxii-profile-row class="profile-row"></xxii-profile-row>
`;

const contactItemTemplate = document.createElement('template');
contactItemTemplate.innerHTML = `
<li class="nav-item contact-item">
  <span class="icon">👤</span>
  <span class="dot"></span>
  <button class="name" type="button"></button>
  <span class="sidebar-pin" role="img" aria-label="Pinned" hidden>📌</span>
  <span class="call-mark hidden"></span>
  <button
    class="link-btn mine hidden"
    type="button"
    data-action="mine"
    title="Next unread reply to you"
  ></button>
  <button
    class="link-btn row-more"
    type="button"
    data-action="more"
    aria-haspopup="menu"
    aria-expanded="false"
    title="Actions"
    aria-label="Actions"
  >
    ⋯
  </button>
  <span class="badge hidden"></span>
  <span class="time"></span>
</li>
`;

const chatItemTemplate = document.createElement('template');
chatItemTemplate.innerHTML = `
<li class="nav-item chat-item">
  <span class="icon"></span>
  <button class="name" type="button"></button>
  <span class="sidebar-pin" role="img" aria-label="Pinned" hidden>📌</span>
  <button
    class="link-btn row-more"
    type="button"
    data-action="more"
    aria-haspopup="menu"
    aria-expanded="false"
    title="Actions"
    aria-label="Actions"
  >
    ⋯
  </button>
  <span class="call-mark hidden"></span>
  <button
    class="link-btn mine hidden"
    type="button"
    data-action="mine"
    title="Next unread reply to you"
  ></button>
  <span class="badge hidden"></span>
  <span class="time"></span>
</li>
`;

const FORM_KINDS = {
  'feed-form': 'feed',
  'chat-form': 'chat',
};

const item = (view, existing) => {
  const contact = view.kind === 'contact';
  const template = contact ? contactItemTemplate : chatItemTemplate;
  const node = existing ?? cloneTemplate(template, '.nav-item');
  if (contact) {
    node.dataset.peer = view.id;
    const dot = node.querySelector('.dot');
    dot.dataset.status = view.status;
    dot.title = view.statusLabel;
    const icon = node.querySelector('.icon');
    if (!showPhoto(icon, view.avatar) && icon.firstElementChild) {
      icon.textContent = '👤';
    }
  } else {
    node.dataset.id = view.id;
    node.querySelector('.icon').textContent = view.icon;
  }
  node.classList.toggle('active', view.active);
  const name = node.querySelector('.name');
  if (name.textContent !== view.name) name.textContent = view.name;
  if (view.active) name.setAttribute('aria-current', 'true');
  else name.removeAttribute('aria-current');
  const time = node.querySelector('.time');
  if (time.textContent !== view.time) time.textContent = view.time;
  node.querySelector('.sidebar-pin').hidden = !view.pinned;
  setBadge(node.querySelector('.badge'), view.unread);
  const mine = node.querySelector('.mine');
  mine.dataset.chat = view.chat;
  mine.textContent = `↩ ${view.replies}`;
  mine.classList.toggle('hidden', view.replies === 0);
  const call = node.querySelector('.call-mark');
  call.classList.toggle('hidden', view.call === null);
  call.textContent = view.call === null ? '' : `📞 ${view.call}`;
  return node;
};

class ChatSidebar extends globalThis.HTMLElement {
  createChannel = null;
  #empty = null;
  #sections = new Map();

  connectedCallback() {
    if (!this.#empty) {
      this.innerHTML = markup;
      this.#empty = this.querySelector('#contacts-empty');
      for (const kind of SECTIONS) {
        this.#sections.set(kind, {
          list: this.querySelector(`#${kind}-list`),
          toggle: this.querySelector(`[data-show="${kind}"]`),
          rows: [],
          expanded: false,
          nodes: new Map(),
        });
      }
    }
    this.addEventListener('submit', this.#submit);
    this.addEventListener('click', this.#click);
  }

  disconnectedCallback() {
    this.removeEventListener('submit', this.#submit);
    this.removeEventListener('click', this.#click);
  }

  get profile() {
    return this.querySelector('xxii-profile-row');
  }

  get settingsNav() {
    return this.querySelector('xxii-settings-nav');
  }

  paintCollections(commands) {
    const rows = commands.map(({ id, iconName, label }) => {
      const row = element('li');
      const button = element('button', 'sidebar-collection');
      button.type = 'button';
      button.dataset.collection = id;
      button.append(createIcon(iconName), document.createTextNode(label));
      row.append(button);
      return row;
    });
    this.querySelector('#collection-list').replaceChildren(...rows);
  }

  setCollection(id) {
    for (const button of this.querySelectorAll('.sidebar-collection')) {
      if (button.dataset.collection === id) {
        button.setAttribute('aria-current', 'page');
      } else {
        button.removeAttribute('aria-current');
      }
    }
  }

  paintContacts(contacts) {
    this.#paint('contact', contacts);
    this.#empty.classList.toggle('hidden', contacts.length > 0);
  }

  paintChannels({ feed, chat }) {
    this.#paint('feed', feed);
    this.#paint('chat', chat);
  }

  #paint(kind, rows) {
    const section = this.#sections.get(kind);
    const pinned = rows.filter((row) => row.pinned);
    const others = rows.filter((row) => !row.pinned);
    section.rows = pinned.concat(others);
    this.#reconcile(kind);
  }

  #reconcile(kind) {
    const section = this.#sections.get(kind);
    const { list, toggle, rows, expanded, nodes } = section;
    const focus = this.ownerDocument.activeElement;
    const collapsed = rows.filter(
      (row, index) =>
        index < VISIBLE_ITEMS ||
        row.pinned ||
        row.active ||
        nodes.get(row.id)?.contains(focus),
    );
    const visible = expanded ? rows : collapsed;
    const next = new Map();
    const children = visible.map((row) => {
      const node = item(row, nodes.get(row.id));
      next.set(row.id, node);
      return node;
    });
    const restoreFocus = list.contains(focus);
    syncChildren(list, children);
    if (restoreFocus && focus.isConnected) focus.focus({ preventScroll: true });
    section.nodes = next;
    const overflow = rows.length - collapsed.length;
    toggle.classList.toggle('hidden', overflow <= 0);
    toggle.setAttribute('aria-expanded', String(expanded));
    toggle.textContent = expanded ? 'Show less' : `Show ${overflow} more`;
  }

  step(direction) {
    const selector = '.nav-item[data-id], .nav-item[data-peer]';
    const visible = [...this.querySelectorAll(selector)].filter(
      (item) => item.offsetParent,
    );
    if (visible.length === 0) return null;
    const active = (item) => item.classList.contains('active');
    const current = visible.findIndex(active);
    const count = visible.length;
    const index = current < 0 ? 0 : (current + direction + count) % count;
    const { peer, id } = visible[index].dataset;
    return peer ? { peer } : { id };
  }

  #submit = async (event) => {
    const form = event.target;
    const kind = FORM_KINDS[form.id];
    if (!kind) return;
    event.preventDefault();
    const input = form.querySelector('input');
    if (input.readOnly || !this.createChannel) return;
    input.readOnly = true;
    try {
      if (await this.createChannel(kind, input.value)) input.value = '';
    } finally {
      input.readOnly = false;
    }
  };

  #click = ({ target }) => {
    const button = target.closest('button');
    if (!button) return;
    const { collection, hosted, show } = button.dataset;
    if (button.id === 'contact-invite') {
      emit(this, 'xxii-sidebar-invite');
    } else if (collection) {
      emit(this, 'xxii-sidebar-collection', collection);
    } else if (hosted) {
      emit(this, 'xxii-sidebar-hosted', hosted);
    } else if (show) {
      const section = this.#sections.get(show);
      section.expanded = !section.expanded;
      this.#reconcile(show);
    }
  };
}

globalThis.customElements.define('xxii-chat-sidebar', ChatSidebar);
