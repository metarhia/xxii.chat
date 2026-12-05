import { button, element, emit } from './view.js';

class CollectionsScreen extends globalThis.HTMLElement {
  #body = null;
  #footer = null;
  #title = null;
  #dispose = null;

  connectedCallback() {
    if (this.#body) return;
    const header = element('header', 'topbar collections-header');
    this.#title = element('h1', 'chat-title');
    this.#title.id = 'collections-title';
    this.#title.tabIndex = -1;
    const sidebar = button('≡', () => emit(this, 'xxii-collections-sidebar'));
    sidebar.classList.add('collections-sidebar');
    sidebar.title = 'Chats';
    sidebar.setAttribute('aria-label', sidebar.title);
    const back = button('‹', () => emit(this, 'xxii-collections-close'));
    back.classList.add('back-btn');
    back.title = 'Back to chat';
    back.setAttribute('aria-label', back.title);
    const context = element('div', 'context');
    context.append(back, this.#title);
    header.append(sidebar, context);
    this.#body = element('div', 'messages collections-body');
    this.#footer = element('footer', 'collections-footer');
    this.append(header, this.#body, this.#footer);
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
    this.#body.replaceChildren();
    this.#footer.replaceChildren();
  }
}

globalThis.customElements.define('xxii-collections-screen', CollectionsScreen);

const filteredCollection = (body, groups, empty, hasGrid = false) => {
  const bar = element('div', 'search collections-filter');
  const search = element('input');
  search.type = 'search';
  search.placeholder = 'Find in collection';
  search.setAttribute('aria-label', search.placeholder);
  const select = element('select');
  select.setAttribute('aria-label', 'Category');
  for (const name of Object.keys(groups)) {
    select.append(element('option', '', name));
  }
  select.hidden = select.options.length < 2;
  const list = element('ul', 'collection-list');
  const status = element('p', 'empty-chat');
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
  bar.append(search);
  const tools = element('div', 'collection-toolbar');
  if (!select.hidden) tools.append(select);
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
    tools.append(views);
    choose('grid');
  }
  body.prepend(bar);
  if (tools.childElementCount) body.append(tools);
  body.append(list, status);
  select.onchange = search.oninput = render;
  render();
  return render;
};

export { filteredCollection };
