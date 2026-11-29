import { ICONS } from './chat.js';
import { showPhoto } from './avatar.js';
import {
  cloneTemplate,
  element,
  emit,
  setBadge,
  syncChildren,
} from './view.js';

const contactItemTemplate = document.createElement('template');
contactItemTemplate.innerHTML = `
<li class="nav-item contact-item">
  <span class="icon">👤</span>
  <span class="dot"></span>
  <span class="name"></span>
  <span class="call-mark hidden"></span>
  <button
    class="link-btn mine hidden"
    type="button"
    data-action="mine"
    title="Next unread reply to you"
  ></button>
  <button
    class="link-btn remove-btn hidden"
    type="button"
    data-action="remove"
    title="Remove from folder"
    aria-label="Remove from folder"
  >
    ×
  </button>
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
  <span class="name"></span>
  <button
    class="link-btn remove-btn hidden"
    type="button"
    data-action="remove"
    title="Remove from folder"
    aria-label="Remove from folder"
  >
    ×
  </button>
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

const folderItemTemplate = document.createElement('template');
folderItemTemplate.innerHTML = `
<li class="folder">
  <div class="nav-item folder-row">
    <svg class="chevron" viewBox="0 0 16 16" aria-hidden="true">
      <path d="m4 6 4 4 4-4" />
    </svg>
    <span class="icon"></span>
    <span class="name"></span>
    <span class="folder-actions">
      <button
        class="link-btn"
        type="button"
        data-action="add"
        title="Add the open chat"
        aria-label="Add the open chat"
      >
        +
      </button>
    </span>
    <button
      class="link-btn row-more"
      type="button"
      data-action="more"
      aria-haspopup="menu"
      aria-expanded="false"
      title="Folder actions"
      aria-label="Folder actions"
    >
      ⋯
    </button>
    <span class="badge hidden"></span>
  </div>
  <ul class="list folder-items"></ul>
</li>
`;

const FORM_KINDS = {
  'feed-form': 'feed',
  'chat-form': 'chat',
  'folder-form': 'folder',
};

const item = (view, existing, folder) => {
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
  node.querySelector('.name').textContent = view.name;
  node.querySelector('.time').textContent = view.time;
  setBadge(node.querySelector('.badge'), view.unread);
  const mine = node.querySelector('.mine');
  mine.dataset.chat = view.chat;
  mine.textContent = `↩ ${view.replies}`;
  mine.classList.toggle('hidden', view.replies === 0);
  const call = node.querySelector('.call-mark');
  call.classList.toggle('hidden', view.call === null);
  call.textContent = view.call === null ? '' : `📞 ${view.call}`;
  const remove = node.querySelector('.remove-btn');
  remove.classList.toggle('hidden', !folder);
  if (folder) {
    remove.dataset.folder = folder;
    remove.dataset.item = view.id;
  }
  return node;
};

const newFolderName = () => {
  const item = element('li', 'nav-item naming');
  item.append(element('span', 'icon', ICONS.folder), element('span', 'name'));
  return item;
};

const paintName = (caption, name, naming) => {
  if (!naming) {
    caption.textContent = name;
    return;
  }
  let input = caption.firstElementChild;
  if (!input) {
    input = element('input', 'rename-input');
    input.type = 'text';
    input.maxLength = 256;
    input.setAttribute('aria-label', 'Folder name');
    caption.replaceChildren(input);
  }
  if (input.value !== naming.text) input.value = naming.text;
};

class ChatSidebar extends globalThis.HTMLElement {
  #contacts = null;
  #empty = null;
  #feeds = null;
  #chats = null;
  #folders = null;
  #rows = new WeakMap();

  connectedCallback() {
    this.#contacts ??= this.querySelector('#contact-list');
    this.#empty ??= this.querySelector('#contacts-empty');
    this.#feeds ??= this.querySelector('#feed-list');
    this.#chats ??= this.querySelector('#chat-list');
    this.#folders ??= this.querySelector('#folder-list');
    this.addEventListener('submit', this.#submit);
    this.addEventListener('click', this.#click);
    this.addEventListener('input', this.#input);
    this.addEventListener('keydown', this.#key);
    this.addEventListener('focusout', this.#blur);
  }

  disconnectedCallback() {
    this.removeEventListener('submit', this.#submit);
    this.removeEventListener('click', this.#click);
    this.removeEventListener('input', this.#input);
    this.removeEventListener('keydown', this.#key);
    this.removeEventListener('focusout', this.#blur);
  }

  paintContacts(contacts) {
    this.#reconcile(this.#contacts, contacts);
    this.#empty.classList.toggle('hidden', contacts.length > 0);
  }

  paintChannels({ feed, chat, folders, naming }) {
    this.#reconcile(this.#feeds, feed);
    this.#reconcile(this.#chats, chat);
    this.#reconcile(this.#folders, folders, naming);
  }

  #reconcile(list, rows, naming = null, folder = '') {
    const previous = this.#rows.get(list);
    const next = new Map();
    const children = rows.map((row) => {
      const key = `${row.kind}/${row.id}`;
      const existing = previous?.get(key);
      const node =
        row.kind === 'folder'
          ? this.#folder(row, existing, naming)
          : item(row, existing, folder);
      next.set(key, node);
      return node;
    });
    if (folder && naming?.id === '' && naming.parent === folder) {
      const item = previous?.get('naming') ?? newFolderName();
      paintName(item.lastElementChild, '', naming);
      children.unshift(item);
      next.set('naming', item);
    }
    syncChildren(list, children);
    this.#rows.set(list, next);
  }

  #folder(view, existing, naming) {
    const folder = existing ?? cloneTemplate(folderItemTemplate, '.folder');
    const row = folder.firstElementChild;
    row.dataset.folder = view.id;
    folder.classList.toggle('open', view.open);
    row.querySelector('.icon').textContent = view.icon;
    for (const button of row.querySelectorAll('[data-action]')) {
      button.dataset.folder = view.id;
    }
    paintName(
      row.querySelector('.name'),
      view.name,
      naming?.id === view.id ? naming : null,
    );
    setBadge(row.querySelector('.badge'), view.unread);
    this.#reconcile(folder.lastElementChild, view.children, naming, view.id);
    return folder;
  }

  #input = ({ target }) => {
    if (target.matches('.rename-input')) this.#name('input', target.value);
  };

  #key = (event) => {
    if (event.isComposing || !event.target.matches('.rename-input')) return;
    event.stopPropagation();
    const action = { Enter: 'commit', Escape: 'cancel' }[event.key];
    if (!action) return;
    event.preventDefault();
    this.#name(action);
  };

  #blur = ({ target }) => {
    if (target.isConnected && target.matches('.rename-input')) {
      this.#name('commit');
    }
  };

  #name(action, value) {
    emit(this, 'xxii-sidebar-name', { action, value });
  }

  focusNaming(wasFocused) {
    const input = this.#folders.querySelector('.rename-input');
    if (!input || this.ownerDocument.activeElement === input) return false;
    input.focus();
    if (wasFocused) {
      input.setSelectionRange(input.value.length, input.value.length);
    } else {
      input.select();
    }
    return true;
  }

  #submit = (event) => {
    const form = event.target;
    const kind = FORM_KINDS[form.id];
    if (!kind) return;
    event.preventDefault();
    const input = form.querySelector('input');
    const detail = { kind, value: input.value };
    const accepted = this.dispatchEvent(
      new CustomEvent('xxii-sidebar-create', { detail, cancelable: true }),
    );
    if (accepted) input.value = '';
  };

  #click = ({ target }) => {
    if (target.closest('#contact-invite')) {
      this.dispatchEvent(new Event('xxii-sidebar-invite'));
    } else if (target.closest('#collections-btn')) {
      this.dispatchEvent(new Event('xxii-sidebar-collections'));
    }
  };
}

globalThis.customElements.define('xxii-chat-sidebar', ChatSidebar);
