import { userName } from './names.js';
import { plainOf } from './markdown.js';
import { showPhoto } from './avatar.js';
import { timeOf } from './view.js';
import { protectionBoard } from './protection-board.js';
import './capture-panel.js';

const noteOf = (peer, state) => protectionBoard.annotate(state, peer);

const rows = document.createElement('template');
rows.innerHTML = `
  <div class="pin-item">
    <div class="who"></div>
    <div class="text"></div>
    <button class="link-btn unpin-btn" type="button">unpin</button>
  </div>
  <li class="member">
    <span class="member-photo" aria-hidden="true" hidden></span>
    <span class="name"><span class="dot"></span><span
      class="handle-text"></span></span>
    <span class="state"></span>
  </li>
`;

const panel = document.createElement('template');
panel.innerHTML = `
  <header class="panel-header">
    <span id="panel-title" class="panel-title">Members</span>
    <span id="panel-meta" class="panel-meta muted" hidden></span>
    <button
      id="panel-close-btn"
      class="link-btn panel-close"
      type="button"
      title="Close panel (Esc)"
      aria-label="Close panel"
    >
      ×
    </button>
  </header>
  <section class="panel-body" data-panel="pins">
    <div id="pin-list" class="pin-list"></div>
  </section>
  <section class="panel-body" data-panel="members">
    <p id="panel-mode" class="panel-mode"></p>
    <div id="group-view" hidden></div>
    <ul id="member-list" class="member-list"></ul>
  </section>
  <xxii-capture-panel
    class="panel-body capture-panel"
    data-panel="capture"
  ></xxii-capture-panel>
  <footer class="panel-bar"></footer>
`;

class ChatPanel extends globalThis.HTMLElement {
  #heading = null;
  #pins = null;
  #members = null;
  #mode = null;
  #group = null;

  connectedCallback() {
    if (!this.#heading) {
      this.append(panel.content.cloneNode(true));
      this.#heading = this.querySelector('#panel-title');
      this.#pins = this.querySelector('#pin-list');
      this.#members = this.querySelector('#member-list');
      this.#mode = this.querySelector('#panel-mode');
      this.#group = this.querySelector('#group-view');
    }
    this.addEventListener('click', this.#click);
    protectionBoard.on('update', this.#linkChanged);
  }

  disconnectedCallback() {
    this.removeEventListener('click', this.#click);
    protectionBoard.off('update', this.#linkChanged);
  }

  #linkChanged = (name) => {
    if (!name.startsWith('mesh:')) return;
    for (const item of this.querySelectorAll('.member[data-note]')) {
      const text = protectionBoard.annotate(
        item.dataset.note,
        item.dataset.peer,
      );
      item.querySelector('.state').textContent = text;
    }
  };

  set heading(text) {
    this.#heading.textContent = text;
  }

  set caption(isCaption) {
    this.#heading.classList.toggle('caption', isCaption);
  }

  set mode(text) {
    this.#mode.textContent = text;
    this.#mode.hidden = text === '';
  }

  get groupView() {
    return this.#group;
  }

  set group(isGroup) {
    this.#group.hidden = !isGroup;
    this.#members.hidden = isGroup;
  }

  get capturePanel() {
    return this.querySelector('xxii-capture-panel');
  }

  focusClose() {
    this.querySelector('#panel-close-btn').focus();
  }

  paintPins(messages, hasMore = false) {
    const items = messages.map((message) => {
      const item = rows.content.firstElementChild.cloneNode(true);
      const time = timeOf(message.timestamp);
      item.dataset.id = message.id;
      item.querySelector('.who').textContent =
        `${userName(message.nick)} at ${time}:`;
      const text = message.title ?? plainOf(message.content);
      item.querySelector('.text').textContent = text || '📎 files';
      return item;
    });
    if (items.length === 0) {
      const empty = this.ownerDocument.createElement('p');
      empty.className = 'empty';
      empty.textContent = 'No pinned messages in this chat';
      items.push(empty);
    }
    if (hasMore) {
      const more = this.ownerDocument.createElement('button');
      more.type = 'button';
      more.className = 'link-btn load-more pins-more';
      more.textContent = 'more pinned messages';
      items.push(more);
    }
    this.#pins.replaceChildren(...items);
  }

  paintMembers(members) {
    const items = members.map(({ avatar, peer, status, nick, state }) => {
      const item = rows.content.lastElementChild.cloneNode(true);
      const photo = item.querySelector('.member-photo');
      photo.hidden = !showPhoto(photo, avatar);
      if (peer) item.dataset.peer = peer;
      const dot = item.querySelector('.dot');
      const handle = userName(nick);
      dot.dataset.status = status;
      dot.textContent = handle.slice(0, 1);
      item.querySelector('.handle-text').textContent = handle
        ? handle.slice(1)
        : 'you';
      item.dataset.note = state;
      item.querySelector('.state').textContent = noteOf(peer, state);
      return item;
    });
    this.#members.replaceChildren(...items);
  }

  #click = ({ target }) => {
    if (target.closest('#panel-close-btn')) {
      this.dispatchEvent(new Event('xxii-panel-close'));
      return;
    }
    const member = target.closest('.member[data-peer]');
    if (member && this.#members.contains(member)) {
      const detail = member.dataset.peer;
      this.dispatchEvent(new CustomEvent('xxii-panel-member', { detail }));
      return;
    }
    if (target.closest('.pins-more')) {
      this.dispatchEvent(new Event('xxii-panel-more-pins'));
      return;
    }
    const pin = target.closest('.pin-item');
    if (pin && this.#pins.contains(pin)) {
      const isUnpin = Boolean(target.closest('.unpin-btn'));
      const detail = { id: pin.dataset.id, isUnpin };
      this.dispatchEvent(new CustomEvent('xxii-panel-pin', { detail }));
    }
  };
}

globalThis.customElements.define('xxii-chat-panel', ChatPanel);
