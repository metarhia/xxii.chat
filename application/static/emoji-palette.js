import { REACTIONS } from './chat.js';
import { t } from './locale.js';
import { element, emit, placeInline } from './view.js';

const createReactionButtons = () =>
  Object.entries(REACTIONS).map(([reaction, emoji]) => {
    const button = element('button', '', emoji);
    button.type = 'button';
    button.title = t(`chat.reaction.${reaction}`);
    button.dataset.action = 'react';
    button.dataset.reaction = reaction;
    return button;
  });

class EmojiPalette extends globalThis.HTMLElement {
  #anchor = null;

  connectedCallback() {
    if (!this.firstChild) this.append(...createReactionButtons());
    this.addEventListener('click', this.#pick);
    this.ownerDocument.addEventListener('click', this.#outside);
  }

  disconnectedCallback() {
    this.removeEventListener('click', this.#pick);
    this.ownerDocument.removeEventListener('click', this.#outside);
    queueMicrotask(() => {
      if (this.isConnected) return;
      this.close();
    });
  }

  #pick = ({ target }) => {
    const button = target.closest('button');
    if (button) emit(this, 'xxii-emoji-pick', button.textContent);
  };

  #outside = ({ target }) => {
    if (!this.contains(target) && !this.#anchor?.contains(target)) {
      this.close();
    }
  };

  get isOpen() {
    return this.#anchor !== null;
  }

  open(anchor) {
    this.#anchor = anchor;
    const rect = anchor.getBoundingClientRect();
    this.classList.remove('hidden');
    const width = this.ownerDocument.defaultView.innerWidth;
    const rtl = this.ownerDocument.documentElement.dir === 'rtl';
    const start = rtl ? width - rect.right : rect.left;
    const left = Math.min(start, width - this.offsetWidth - 8);
    const top = rect.top - this.offsetHeight - 4;
    placeInline(this, Math.max(8, left));
    this.style.top = `${Math.max(8, top)}px`;
  }

  close() {
    this.#anchor = null;
    this.classList.add('hidden');
  }
}

globalThis.customElements.define('xxii-emoji-palette', EmojiPalette);

export { createReactionButtons };
