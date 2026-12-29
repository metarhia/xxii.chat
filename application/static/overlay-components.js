import { createIcon } from './icons.js';
import { Menu } from './overlays.js';
import { t } from './locale.js';
import { fill } from './locale-view.js';
import { inlineStep } from './view.js';

const SWIPE_PX = 50;
const SWITCHER_LIMIT = 12;
const HIDDEN_RANK = 2;

const byRelevance = (a, b) =>
  a.rank - b.rank || b.unread - a.unread || b.time - a.time;

const createMark = () => {
  const mark = document.createElement('span');
  mark.className = 'hidden-mark';
  mark.textContent = t('shell.switcher.hidden');
  return mark;
};

const lightboxTemplate = document.createElement('template');
lightboxTemplate.innerHTML = `
  <header class="lightbox-bar">
    <span class="lightbox-name"></span>
    <span class="lightbox-count"></span>
    <button class="link-btn" type="button" data-lightbox="download"
      data-t="shell.lightbox.download"></button>
    <button class="link-btn" type="button" data-lightbox="close"
      data-t-aria="shell.lightbox.close">×</button>
  </header>
  <div class="lightbox-stage" data-lightbox="close">
    <button class="lightbox-nav" type="button" data-lightbox="prev"
      data-t-aria="shell.lightbox.prev">‹</button>
    <img class="lightbox-image" alt="" />
    <button class="lightbox-nav" type="button" data-lightbox="next"
      data-t-aria="shell.lightbox.next">›</button>
  </div>
`;

class Lightbox extends globalThis.HTMLElement {
  #listeners = null;
  #image = null;
  #name = null;
  #count = null;
  #files = [];
  #index = 0;
  #startX = 0;
  #isSwiped = false;
  #loadImage = null;
  #showId = 0;

  set loadImage(load) {
    this.#loadImage = load;
  }

  connectedCallback() {
    if (!this.#image) {
      this.append(lightboxTemplate.content.cloneNode(true));
      fill(this);
      this.#image = this.querySelector('.lightbox-image');
      this.#name = this.querySelector('.lightbox-name');
      this.#count = this.querySelector('.lightbox-count');
    }
    this.#listeners?.abort();
    this.#listeners = new AbortController();
    const { signal } = this.#listeners;
    this.addEventListener(
      'pointerdown',
      (event) => {
        this.#startX = event.clientX;
      },
      { signal },
    );
    this.addEventListener(
      'pointerup',
      (event) => {
        const distance = event.clientX - this.#startX;
        const isTouch = event.pointerType !== 'mouse';
        this.#isSwiped = isTouch && Math.abs(distance) > SWIPE_PX;
        const step = inlineStep(this, distance < 0 ? 1 : -1);
        if (this.#isSwiped) this.step(step);
      },
      { signal },
    );
    this.addEventListener('click', (event) => this.#handleClick(event), {
      signal,
    });
  }

  disconnectedCallback() {
    this.#listeners?.abort();
    this.#listeners = null;
    this.#showId++;
  }

  #handleClick(event) {
    if (this.#isSwiped) return void (this.#isSwiped = false);
    if (event.target === this.#image) return;
    const action = event.target.closest('[data-lightbox]')?.dataset.lightbox;
    if (action === 'prev' || action === 'next') {
      this.step(action === 'prev' ? -1 : 1);
    } else if (action === 'close') {
      this.dispatchEvent(new Event('xxii-lightbox-close', { bubbles: true }));
    } else if (action === 'download' && this.file) {
      this.dispatchEvent(
        new CustomEvent('xxii-lightbox-download', {
          bubbles: true,
          detail: this.file,
        }),
      );
    }
  }

  get isOpen() {
    return this.#files.length > 0;
  }

  get file() {
    return this.#files[this.#index] ?? null;
  }

  present(url) {
    if (!url || !this.#image) return;
    if (this.#image.getAttribute('src') !== url) this.#image.src = url;
  }

  open(files, index) {
    this.#files = files;
    this.#index = index;
    this.classList.toggle('single', files.length < 2);
    this.classList.remove('hidden');
    this.#show().catch(() => {});
  }

  step(delta) {
    const count = this.#files.length;
    if (count < 2) return;
    this.#index = (this.#index + delta + count) % count;
    this.#show().catch(() => {});
  }

  async #show() {
    const { file } = this;
    const showId = ++this.#showId;
    this.#name.textContent = file.name;
    this.#count.textContent = `${this.#index + 1} / ${this.#files.length}`;
    this.#image.removeAttribute('src');
    this.#image.alt = file.name;
    const url = await this.#loadImage(file);
    const current = showId === this.#showId && this.isConnected;
    if (url && current && this.file === file) this.#image.src = url;
  }

  close() {
    this.#files = [];
    this.#image.removeAttribute('src');
    this.classList.add('hidden');
  }
}

const switcherTemplate = document.createElement('template');
switcherTemplate.innerHTML = `
  <input type="text" data-t-placeholder="shell.switcher.placeholder"
    autocomplete="off" spellcheck="false"
    data-t-aria="shell.switcher.chatName" />
  <ul class="switcher-list" role="listbox"></ul>
`;

class Switcher extends globalThis.HTMLElement {
  #listeners = null;
  #input = null;
  #list = null;
  #entries = [];
  #matches = [];
  #index = 0;
  #placeholder = '';

  connectedCallback() {
    if (!this.#input) {
      this.append(switcherTemplate.content.cloneNode(true));
      fill(this);
      this.#input = this.querySelector('input');
      this.#placeholder = this.#input.placeholder;
      this.#list = this.querySelector('ul');
    }
    this.#listeners?.abort();
    this.#listeners = new AbortController();
    const { signal } = this.#listeners;
    this.#input.addEventListener('input', () => this.#render(), { signal });
    this.#input.addEventListener('keydown', (event) => this.#handleKey(event), {
      signal,
    });
    this.#list.addEventListener(
      'click',
      (event) => {
        const item = event.target.closest('[data-index]');
        if (item) this.#select(Number(item.dataset.index));
      },
      { signal },
    );
    this.#list.addEventListener(
      'pointermove',
      (event) => {
        const item = event.target.closest('[data-index]');
        if (item) this.#highlight(Number(item.dataset.index));
      },
      { signal },
    );
  }

  disconnectedCallback() {
    this.#listeners?.abort();
    this.#listeners = null;
  }

  get isOpen() {
    return !this.classList.contains('hidden');
  }

  open(entries, placeholder = this.#placeholder) {
    this.#entries = entries;
    this.#input.value = '';
    this.#input.placeholder = placeholder;
    this.classList.remove('hidden');
    this.#render();
    this.#input.focus();
  }

  close() {
    this.classList.add('hidden');
    this.#entries = [];
  }

  #handleKey(event) {
    const moves = { ArrowDown: 1, ArrowUp: -1 };
    const move = moves[event.key];
    if (move) {
      event.preventDefault();
      const count = this.#matches.length;
      return void this.#highlight((this.#index + move + count) % count);
    }
    if (event.key !== 'Enter') return;
    event.preventDefault();
    this.#select(this.#index);
  }

  #render() {
    const query = this.#input.value.trim().toLowerCase();
    const matches = [];
    for (const entry of this.#entries) {
      const label = entry.label.toLowerCase();
      if ((!query && entry.searchOnly) || !label.includes(query)) continue;
      const isPrefix = label.slice(1).startsWith(query);
      const base = query && !isPrefix ? 1 : 0;
      const rank = entry.hidden ? base + HIDDEN_RANK : base;
      matches.push({ ...entry, rank });
    }
    this.#matches = matches.toSorted(byRelevance).slice(0, SWITCHER_LIMIT);
    const items = this.#matches.map((entry, index) => {
      const item = document.createElement('li');
      item.dataset.index = index;
      item.setAttribute('role', 'option');
      const icon = document.createElement('span');
      icon.className = 'icon';
      if (entry.iconName) icon.append(createIcon(entry.iconName));
      else icon.textContent = entry.icon;
      const label = document.createElement('span');
      label.className = 'name';
      label.textContent = entry.label;
      const kind = document.createElement('span');
      kind.className = 'kind';
      kind.textContent =
        entry.unread > 0
          ? t('shell.switcher.new', { count: entry.unread })
          : t(`shell.switcher.kind.${entry.kind}`);
      item.append(icon, label);
      if (entry.hidden) item.append(createMark());
      item.append(kind);
      return item;
    });
    if (items.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'empty';
      empty.textContent = t('shell.switcher.empty');
      items.push(empty);
    }
    this.#list.replaceChildren(...items);
    this.#highlight(0);
  }

  #highlight(index) {
    this.#index = index;
    for (const item of this.#list.children) {
      const isActive = Number(item.dataset.index) === index;
      item.classList.toggle('active', isActive);
      if (isActive) item.scrollIntoView({ block: 'nearest' });
    }
  }

  #select(index) {
    const entry = this.#matches[index];
    if (entry) {
      this.dispatchEvent(
        new CustomEvent('xxii-switcher-select', {
          bubbles: true,
          detail: entry,
        }),
      );
    }
  }
}

class MenuElement extends globalThis.HTMLElement {
  #menu = null;

  configure(options) {
    this.#menu ??= new Menu(this, options);
    return this.#menu;
  }

  disconnectedCallback() {
    this.#menu?.close();
  }
}

globalThis.customElements.define('xxii-menu', MenuElement);
globalThis.customElements.define('xxii-lightbox', Lightbox);
globalThis.customElements.define('xxii-switcher', Switcher);
