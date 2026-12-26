import { menuButton } from './icons.js';
import { bare, t } from './locale.js';
import { findButton, findField, ScreenFind } from './screen-find.js';
import { button, element, emit } from './view.js';

const FIND_KEEP = [
  '#collections-find',
  '#collections-find-bar',
  '.collection-list',
  '.collection-toolbar',
].join(', ');

class CollectionsScreen extends globalThis.HTMLElement {
  #body = null;
  #footer = null;
  #title = null;
  #find = null;
  #apply = null;
  #dispose = null;
  #connection = null;

  connectedCallback() {
    if (!this.#body) {
      const doc = this.ownerDocument;
      const header = element('header', 'topbar collections-header');
      const sidebar = menuButton(doc);
      sidebar.addEventListener('click', () => {
        emit(this, 'xxii-collections-sidebar');
      });
      this.#title = element('h2', 'settings-title');
      this.#title.id = 'collections-title';
      this.#title.tabIndex = -1;
      const findLabel = t('chat.collections.find');
      const search = findButton(doc, findLabel, 'collections-find');
      search.classList.add('hidden');
      const field = findField(doc, findLabel);
      field.bar.id = 'collections-find-bar';
      this.#find = new ScreenFind(
        doc,
        search,
        field.bar,
        field.input,
        FIND_KEEP,
      );
      this.#find.onInput = (value) => this.#apply?.(value);
      this.#find.onClose = () => this.closeFind();
      header.append(sidebar, this.#title, search);
      this.#body = element('div', 'messages collections-body');
      this.#footer = element('footer', 'collections-footer');
      this.append(header, field.bar, this.#body, this.#footer);
    }
    this.#connection?.abort();
    this.#connection = new AbortController();
    const { signal } = this.#connection;
    this.#find.connect(signal);
    this.#find.button.addEventListener('click', () => this.toggleFind(), {
      signal,
    });
  }

  disconnectedCallback() {
    this.#connection?.abort();
    this.#connection = null;
  }

  show(title, build) {
    this.clear();
    this.#title.textContent = title;
    this.#dispose = build(this.#body, this.#footer) ?? null;
    this.#body.scrollTop = 0;
    this.#title.focus({ preventScroll: true });
  }

  clear() {
    this.#dispose?.();
    this.#dispose = null;
    this.#apply = null;
    if (this.#find?.open) this.#find.open = false;
    this.#find?.button.classList.add('hidden');
    this.#body.replaceChildren();
    this.#footer.replaceChildren();
  }

  armFind(apply) {
    this.#apply = apply;
    this.#find.button.classList.remove('hidden');
  }

  toggleFind() {
    if (this.#find.button.classList.contains('hidden')) return;
    if (this.#find.open) {
      this.closeFind();
    } else {
      this.#find.open = true;
      this.#find.focus();
    }
  }

  closeFind() {
    if (!this.#find?.open) return false;
    this.#find.open = false;
    this.#apply?.('');
    return true;
  }
}

globalThis.customElements.define('xxii-collections-screen', CollectionsScreen);

const filteredCollection = (body, groups, empty, hasGrid = false) => {
  const screen = body.closest('xxii-collections-screen');
  const select = element('select');
  select.setAttribute('aria-label', t('chat.collections.category'));
  for (const name of Object.keys(groups)) {
    select.append(element('option', '', name));
  }
  select.hidden = select.options.length < 2;
  const list = element('ul', 'collection-list');
  const status = element('p', 'empty-chat');
  status.setAttribute('role', 'status');
  let query = '';
  const render = () => {
    const rows = groups[select.value]();
    const matches = rows.filter(({ text }) =>
      bare(text).toLowerCase().includes(query),
    );
    list.replaceChildren(...matches.map(({ row }) => row));
    status.hidden = matches.length > 0;
    status.textContent =
      query && rows.length ? t('chat.collections.noMatch') : empty;
  };
  const tools = element('div', 'collection-toolbar');
  if (!select.hidden) tools.append(select);
  if (hasGrid) {
    const views = element('div', 'collections-layout');
    views.setAttribute('role', 'group');
    views.setAttribute('aria-label', t('chat.collections.layout'));
    const grid = button(t('chat.collections.grid'));
    const rows = button(t('chat.collections.list'));
    const choose = (layout) => {
      list.dataset.layout = layout;
      grid.setAttribute('aria-pressed', String(layout === 'grid'));
      rows.setAttribute('aria-pressed', String(layout === 'list'));
    };
    grid.onclick = () => choose('grid');
    rows.onclick = () => choose('list');
    views.append(grid, rows);
    tools.append(views);
    choose('grid');
  }
  if (tools.childElementCount) body.append(tools);
  body.append(list, status);
  select.onchange = render;
  screen?.armFind((value) => {
    query = value;
    render();
  });
  render();
  return render;
};

export { filteredCollection };
