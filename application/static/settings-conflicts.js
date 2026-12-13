import { LABELS } from './conflict-strategies.js';
import { element, emit } from './view.js';

const markup = `
<h3 class="settings-group">REMEMBERED CHOICES</h3>
<p class="row-note conflicts-note">
  A remembered choice settles new conflicts of one collection without asking.
  It never overrides the collection's authority, rules or access: a conflict
  that choice cannot settle is shown to you.
</p>
<div class="settings-rows" id="conflict-rows"></div>
<p class="row-note" id="conflict-empty">No choice is remembered yet</p>
`;

const MENU = ['manual', 'prefer-local', 'prefer-remote', 'keep-both'];

const optionOf = (strategy, label) => {
  const option = element('option', '', label);
  option.value = strategy;
  return option;
};

const textOf = ({ strategy, resolver }) =>
  strategy === 'custom' ? `Use the ${resolver} rule` : LABELS[strategy];

const createRow = ({ entity, saved }) => {
  const row = element('div', 'row');
  row.dataset.entity = entity;
  const text = element('span', 'row-text');
  text.append(element('span', 'row-label', entity));
  const field = element('span', 'row-field');
  const select = element('select');
  select.setAttribute('aria-label', `Choice for ${entity}`);
  select.append(optionOf('manual', 'Ask me each time'));
  for (const strategy of MENU.slice(1)) {
    select.append(optionOf(strategy, LABELS[strategy]));
  }
  if (!MENU.includes(saved.strategy)) {
    select.append(optionOf(saved.strategy, textOf(saved)));
  }
  select.value = saved.strategy;
  const forget = element('button', 'link-btn', 'Forget');
  forget.type = 'button';
  forget.dataset.action = 'forget';
  field.append(select, forget);
  row.append(text, field);
  return row;
};

class ConflictsPage extends globalThis.HTMLElement {
  #rows = [];

  connectedCallback() {
    if (!this.querySelector('#conflict-rows')) this.innerHTML = markup;
    this.addEventListener('change', this.#change);
    this.addEventListener('click', this.#click);
    this.#paint();
  }

  disconnectedCallback() {
    this.removeEventListener('change', this.#change);
    this.removeEventListener('click', this.#click);
  }

  set rows(value) {
    this.#rows = value;
    this.#paint();
  }

  #paint() {
    const list = this.querySelector('#conflict-rows');
    if (!list) return;
    list.replaceChildren(...this.#rows.map(createRow));
    this.querySelector('#conflict-empty').hidden = this.#rows.length > 0;
  }

  #change = ({ target }) => {
    const row = target.closest('.row');
    if (!row || target.localName !== 'select') return;
    const saved = this.#rows.find(
      ({ entity }) => entity === row.dataset.entity,
    );
    const resolver = saved?.saved.resolver;
    const strategy = target.value;
    const detail = { entity: row.dataset.entity, strategy };
    if (strategy === saved?.saved.strategy && resolver) {
      detail.resolver = resolver;
    }
    emit(this, 'xxii-conflict-preference', detail);
  };

  #click = ({ target }) => {
    const button = target.closest('button');
    const row = button?.closest('.row');
    if (button?.dataset.action !== 'forget' || !row) return;
    emit(this, 'xxii-conflict-preference', {
      entity: row.dataset.entity,
      strategy: null,
    });
  };
}

globalThis.customElements.define('xxii-settings-conflicts', ConflictsPage);
