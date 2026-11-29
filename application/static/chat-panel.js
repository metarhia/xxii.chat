import { plainOf } from './markdown.js';
import { showPhoto } from './avatar.js';
import { timeOf } from './view.js';

const rows = document.createElement('template');
rows.innerHTML = `
  <div class="pin-item">
    <div class="who"></div>
    <div class="text"></div>
    <button class="link-btn unpin-btn" type="button">unpin</button>
  </div>
  <li class="member">
    <span class="member-photo" aria-hidden="true" hidden></span>
    <span class="dot"></span>
    <span class="name"></span>
    <span class="state"></span>
  </li>
`;

class ChatPanel extends globalThis.HTMLElement {
  #heading = null;
  #pins = null;
  #members = null;

  connectedCallback() {
    this.#heading ??= this.querySelector('#panel-title');
    this.#pins ??= this.querySelector('#pin-list');
    this.#members ??= this.querySelector('#member-list');
    this.addEventListener('click', this.#click);
  }

  disconnectedCallback() {
    this.removeEventListener('click', this.#click);
  }

  set heading(text) {
    this.#heading.textContent = text;
  }

  focusClose() {
    this.querySelector('#panel-close-btn').focus();
  }

  paintPins(messages) {
    const items = messages.map((message) => {
      const item = rows.content.firstElementChild.cloneNode(true);
      const time = timeOf(message.timestamp);
      item.dataset.id = message.id;
      item.querySelector('.who').textContent = `${message.nick} at ${time}:`;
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
    this.#pins.replaceChildren(...items);
  }

  paintMembers(members) {
    const items = members.map(({ avatar, peer, status, nick, state }) => {
      const item = rows.content.lastElementChild.cloneNode(true);
      const photo = item.querySelector('.member-photo');
      photo.hidden = !showPhoto(photo, avatar);
      if (peer) item.dataset.peer = peer;
      item.querySelector('.dot').dataset.status = status;
      item.querySelector('.name').textContent = nick;
      item.querySelector('.state').textContent = state;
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
    const pin = target.closest('.pin-item');
    if (pin && this.#pins.contains(pin)) {
      const isUnpin = Boolean(target.closest('.unpin-btn'));
      const detail = { id: pin.dataset.id, isUnpin };
      this.dispatchEvent(new CustomEvent('xxii-panel-pin', { detail }));
    }
  };
}

globalThis.customElements.define('xxii-chat-panel', ChatPanel);
