import { emit } from './view.js';
import { threadOf } from './replies.js';

class ChatThreads {
  #selection = null;
  #target = '';

  get selection() {
    return this.#selection;
  }

  enter(root, chosen, fromBottom) {
    const offset = this.#selection?.offset ?? fromBottom;
    const moved = this.#selection?.moved ?? false;
    this.#selection = { root, chosen, offset, moved, cleared: false };
  }

  drop() {
    if (!this.#selection) return false;
    this.#selection = null;
    this.#target = '';
    return true;
  }

  items(view) {
    if (!this.#selection || !view) return [];
    const { root } = this.#selection;
    const items = threadOf(view.replies, root).map((reply) => reply.id);
    if (view.records.has(root)) items.unshift(root);
    return items;
  }

  chosen(ids) {
    const chosen = this.#selection?.chosen;
    if (ids.includes(chosen)) return chosen;
    return ids.at(-1) ?? '';
  }

  step(ids, direction) {
    if (!this.#selection) return '';
    const index = ids.indexOf(this.chosen(ids)) + direction;
    const next = ids[index];
    if (!next) return '';
    this.#selection.chosen = next;
    return next;
  }

  choose(id) {
    this.#selection.chosen = id;
    this.#selection.cleared = false;
    this.#target = id;
  }

  markMoved() {
    if (this.#selection) this.#selection.moved = true;
  }

  replyTarget(explicit, view) {
    if (explicit || !this.#selection || this.#selection.cleared) {
      return explicit;
    }
    return this.#target || (this.items(view).at(-1) ?? '');
  }

  resetReply(id) {
    this.#target = '';
    if (id && this.#selection) this.#selection.cleared = false;
  }

  cancelReply() {
    if (this.#selection) this.#selection.cleared = true;
  }

  sent(selection, wasEnding, isInside, id) {
    if (!selection || selection !== this.#selection) return false;
    if (wasEnding && selection.cleared) return true;
    if (isInside) selection.chosen = id;
    return false;
  }
}

const markup = `
<button
  id="selection-prev"
  class="link-btn"
  type="button"
  title="Previous message in the thread ([)"
  aria-label="Previous message in the thread"
>
  ‹
</button>
<span aria-atomic="true">
  <span class="visually-hidden">Thread, </span>
  <span id="selection-position"></span>
</span>
<button
  id="selection-next"
  class="link-btn"
  type="button"
  title="Next message in the thread (])"
  aria-label="Next message in the thread"
>
  ›
</button>
<button
  id="selection-close"
  class="link-btn selection-close"
  type="button"
  title="Clear thread selection (Esc)"
  aria-label="Clear thread selection"
>
  ✕
</button>
`;

class ThreadBar extends globalThis.HTMLElement {
  #position = null;
  #prev = null;
  #next = null;

  connectedCallback() {
    if (!this.#position) this.innerHTML = markup;
    this.#position ??= this.querySelector('#selection-position');
    this.#prev ??= this.querySelector('#selection-prev');
    this.#next ??= this.querySelector('#selection-next');
    this.addEventListener('click', this.#click);
  }

  disconnectedCallback() {
    this.removeEventListener('click', this.#click);
  }

  #click = ({ target }) => {
    const button = target.closest('button');
    if (!button || button.disabled) return;
    if (button.id === 'selection-close') {
      emit(this, 'xxii-thread-close');
      return;
    }
    if (button !== this.#prev && button !== this.#next) return;
    const detail = button === this.#prev ? -1 : 1;
    emit(this, 'xxii-thread-step', detail);
  };

  paint(isOpen, ids, chosen) {
    this.classList.toggle('hidden', !isOpen);
    if (!isOpen) {
      this.#position.textContent = '';
      return;
    }
    const index = ids.indexOf(chosen);
    const position = `${index + 1} of ${ids.length}`;
    if (this.#position.textContent !== position) {
      this.#position.textContent = position;
    }
    this.#prev.disabled = index <= 0;
    this.#next.disabled = index >= ids.length - 1;
  }
}

globalThis.customElements.define('xxii-thread-bar', ThreadBar);

export { ChatThreads };
