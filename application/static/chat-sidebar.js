const FORM_KINDS = {
  'feed-form': 'feed',
  'chat-form': 'chat',
  'folder-form': 'folder',
};

class ChatSidebar extends globalThis.HTMLElement {
  #contacts = null;
  #empty = null;
  #feeds = null;
  #chats = null;
  #folders = null;

  connectedCallback() {
    this.#contacts ??= this.querySelector('#contact-list');
    this.#empty ??= this.querySelector('#contacts-empty');
    this.#feeds ??= this.querySelector('#feed-list');
    this.#chats ??= this.querySelector('#chat-list');
    this.#folders ??= this.querySelector('#folder-list');
    this.addEventListener('submit', this.#submit);
    this.addEventListener('click', this.#click);
  }

  disconnectedCallback() {
    this.removeEventListener('submit', this.#submit);
    this.removeEventListener('click', this.#click);
  }

  paintContacts(items) {
    this.#contacts.replaceChildren(...items);
    this.#empty.classList.toggle('hidden', items.length > 0);
  }

  paintChannels({ feed, chat }) {
    this.#feeds.replaceChildren(...feed);
    this.#chats.replaceChildren(...chat);
  }

  paintFolders(items) {
    this.#folders.replaceChildren(...items);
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
