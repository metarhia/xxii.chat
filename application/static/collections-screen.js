import { button, element, emit } from './view.js';

class CollectionsScreen extends globalThis.HTMLElement {
  #body = null;
  #title = null;
  #dispose = null;

  connectedCallback() {
    if (this.#body) return;
    const header = element('header', 'collections-header');
    this.#title = element('h1');
    this.#title.id = 'collections-title';
    this.#title.tabIndex = -1;
    const sidebar = button('Sidebar', () =>
      emit(this, 'xxii-collections-sidebar'),
    );
    sidebar.classList.add('collections-sidebar');
    const back = button('Back to chat', () =>
      emit(this, 'xxii-collections-close'),
    );
    header.append(sidebar, this.#title, back);
    this.#body = element('div', 'collections-body');
    this.append(header, this.#body);
  }

  show(title, build) {
    this.clear();
    this.#title.textContent = title;
    this.#dispose = build(this.#body) ?? null;
    this.#body.scrollTop = 0;
    this.#title.focus({ preventScroll: true });
  }

  clear() {
    this.#dispose?.();
    this.#dispose = null;
    this.#body.replaceChildren();
  }
}

globalThis.customElements.define('xxii-collections-screen', CollectionsScreen);

const filteredCollection = (body, groups, empty, hasGrid = false) => {
  const bar = element('div', 'collection-toolbar collections-filter');
  const search = element('input');
  search.type = 'search';
  search.placeholder = 'Filter';
  search.setAttribute('aria-label', 'Filter collection');
  const select = element('select');
  select.setAttribute('aria-label', 'Category');
  for (const name of Object.keys(groups)) {
    select.append(element('option', '', name));
  }
  select.hidden = select.options.length < 2;
  const list = element('ul', 'collection-list');
  const status = element('p', 'collection-empty');
  status.setAttribute('role', 'status');
  const render = () => {
    const query = search.value.trim().toLowerCase();
    const rows = groups[select.value]();
    const matches = rows.filter(({ text }) =>
      text.toLowerCase().includes(query),
    );
    list.replaceChildren(...matches.map(({ row }) => row));
    status.hidden = matches.length > 0;
    status.textContent = query && rows.length ? 'No matching items.' : empty;
  };
  bar.append(select, search);
  if (hasGrid) {
    const views = element('div', 'collections-layout');
    views.setAttribute('role', 'group');
    views.setAttribute('aria-label', 'Collection layout');
    const grid = button('Grid');
    const rows = button('List');
    const choose = (layout) => {
      list.dataset.layout = layout;
      grid.setAttribute('aria-pressed', String(layout === 'grid'));
      rows.setAttribute('aria-pressed', String(layout === 'list'));
    };
    grid.onclick = () => choose('grid');
    rows.onclick = () => choose('list');
    views.append(grid, rows);
    bar.append(views);
    choose('grid');
  }
  body.append(bar, list, status);
  select.onchange = search.oninput = render;
  render();
  return render;
};

export { filteredCollection };
