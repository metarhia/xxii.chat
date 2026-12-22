import { t } from './locale.js';
import { fill } from './locale-view.js';
import { dateOf, element, emit, optionOf } from './view.js';

const NOTE_LIMIT = 500;

const STATE_TEXT = {
  unknown: 'settings.access.state.unknown',
  requested: 'settings.access.state.requested',
  refused: 'settings.access.state.refused',
  withdrawn: 'settings.access.state.withdrawn',
  accepted: 'settings.access.state.accepted',
};

const ACCESS_TEXT = {
  public: 'settings.access.mode.public',
  private: 'settings.access.mode.private',
};

const ITEM_STATES = {
  requested: 'settings.access.item.requested',
  accepted: 'settings.access.item.accepted',
  refused: 'settings.access.item.refused',
  withdrawn: 'settings.access.item.withdrawn',
};

const FILTERS = [
  ['', 'settings.access.filter.all'],
  ['requested', 'settings.access.filter.requested'],
  ['accepted', 'settings.access.filter.accepted'],
  ['refused', 'settings.access.filter.refused'],
  ['withdrawn', 'settings.access.filter.withdrawn'],
];

const ACTIONS = {
  requested: [
    ['accept', 'settings.access.accept'],
    ['refuse', 'settings.access.refuse'],
  ],
  refused: [['accept', 'settings.access.accept']],
  withdrawn: [['accept', 'settings.access.accept.again']],
  accepted: [['withdraw', 'settings.access.withdraw']],
};

const markup = `
<h3 class="settings-group" data-t="settings.access.group"></h3>
<div class="access-panel">
  <span class="row-label" id="access-state"></span>
  <span class="row-note" id="access-mode"></span>
  <span class="row-note" id="access-until" hidden></span>
  <span class="row-note" id="access-reason" hidden></span>
  <span class="row-note" id="access-note" hidden></span>
  <form id="access-request" class="access-form" hidden>
    <textarea name="note" rows="3" maxlength="${NOTE_LIMIT}"
      data-t-aria="settings.access.note.aria"
      data-t-placeholder="settings.access.note.placeholder"></textarea>
    <button class="link-btn" type="submit"
      data-t="settings.access.ask"></button>
  </form>
  <p class="row-note access-error" id="access-error" role="alert"></p>
</div>
<div class="row">
  <span class="row-text">
    <span class="row-label" data-t="settings.access.person"></span>
    <span class="row-note" data-t="settings.access.person.note"></span>
  </span>
  <span class="row-field">
    <code id="access-person" class="id-preview" translate="no"></code>
    <button id="access-copy" class="link-btn" type="button"
      data-t="settings.access.person.copy"
      data-t-aria="settings.access.person.copy.aria" disabled>
    </button>
  </span>
</div>
<section id="access-admin" hidden>
  <header class="access-header">
    <h3 class="settings-group" data-t="settings.access.accounts.group"></h3>
    <select id="access-filter"
      data-t-aria="settings.access.filter.aria"></select>
  </header>
  <p class="row-note settings-note" id="access-empty" hidden
    data-t="settings.access.empty">
  </p>
  <ul class="access-list" id="access-list"></ul>
  <button id="access-more" class="link-btn" type="button" hidden
    data-t="settings.access.more">
  </button>
</section>
`;

const decisionOf = (item) => {
  const state = t(ITEM_STATES[item.state] ?? '') || item.state;
  const at = item.at ? dateOf(item.at) : '';
  if (state && at) return t('settings.access.decision', { state, time: at });
  return [state, at].filter(Boolean).join(', ');
};

const actionButton = (action, label, userId) => {
  const button = element('button', 'link-btn', label);
  button.type = 'button';
  button.dataset.action = action;
  button.dataset.user = userId;
  return button;
};

const itemOf = (item) => {
  const node = element('li', 'access-item');
  const head = element('div', 'access-item-head');
  const id = element('span', 'row-label', item.userId);
  id.setAttribute('translate', 'no');
  head.append(element('span', 'row-note', decisionOf(item)), id);
  node.append(head);
  if (item.note) {
    node.append(element('p', 'access-quote', item.note));
  }
  if (item.reason) {
    node.append(
      element(
        'p',
        'row-note',
        t('settings.access.reason', { reason: item.reason }),
      ),
    );
  }
  const actions = ACTIONS[item.state] ?? [];
  if (actions.length === 0) return node;
  const reason = element('input', 'access-reason');
  reason.type = 'text';
  reason.maxLength = NOTE_LIMIT;
  reason.placeholder = t('settings.access.reason.placeholder');
  reason.setAttribute('aria-label', t('settings.access.reason.aria'));
  const buttons = element('div', 'access-actions');
  for (const [action, key] of actions) {
    buttons.append(actionButton(action, t(key), item.userId));
  }
  node.append(reason, buttons);
  return node;
};

class AccessPage extends globalThis.HTMLElement {
  #mounted = false;
  #view = null;
  #account = '';
  #items = [];
  #total = 0;
  #busy = false;

  connectedCallback() {
    if (!this.#mounted) this.#mount();
    this.addEventListener('submit', this.#submit);
    this.addEventListener('click', this.#click);
    this.addEventListener('change', this.#change);
    this.#paint();
  }

  disconnectedCallback() {
    this.removeEventListener('submit', this.#submit);
    this.removeEventListener('click', this.#click);
    this.removeEventListener('change', this.#change);
  }

  set view(value) {
    this.#view = value;
    this.#paint();
  }

  set account(userId) {
    this.#account = userId;
    this.#paintAccount();
  }

  set accounts({ items, total }) {
    this.#items = items;
    this.#total = total;
    this.#paintList();
  }

  set busy(value) {
    this.#busy = value;
    this.#paintBusy();
  }

  set error(text) {
    const node = this.querySelector('#access-error');
    if (node) node.textContent = text;
  }

  done() {
    this.querySelector('#access-request')?.reset();
  }

  #mount() {
    this.#mounted = true;
    this.innerHTML = markup;
    fill(this);
    const select = this.querySelector('#access-filter');
    for (const [value, key] of FILTERS) {
      select.append(optionOf(value, t(key)));
    }
  }

  #show(selector, text) {
    const node = this.querySelector(selector);
    node.textContent = text;
    node.hidden = text === '';
  }

  #paint() {
    if (!this.#mounted) return;
    const view = this.#view;
    const state = view?.state ?? '';
    const isAdministrator = view?.administrator === true;
    const access = STATE_TEXT[state]
      ? t(STATE_TEXT[state])
      : t('settings.access.signin');
    const label = isAdministrator ? t('settings.access.admin') : access;
    this.querySelector('#access-state').textContent = label;
    this.#show(
      '#access-mode',
      ACCESS_TEXT[view?.access] ? t(ACCESS_TEXT[view.access]) : '',
    );
    const until = view?.until ? dateOf(view.until) : '';
    const keep = until ? t('settings.access.until', { until }) : '';
    this.#show('#access-until', keep);
    const reason = view?.reason
      ? t('settings.access.reason', { reason: view.reason })
      : '';
    this.#show('#access-reason', isAdministrator ? '' : reason);
    const isWaiting = state === 'requested' && view?.note;
    this.#show(
      '#access-note',
      isWaiting ? t('settings.access.note', { note: view.note }) : '',
    );
    this.querySelector('#access-request').hidden = state !== 'unknown';
    this.querySelector('#access-admin').hidden = !isAdministrator;
    this.#paintAccount();
  }

  #paintAccount() {
    if (!this.#mounted) return;
    const node = this.querySelector('#access-person');
    node.textContent = this.#account;
    node.title = this.#account;
    this.#paintBusy();
  }

  #paintList() {
    if (!this.#mounted) return;
    const list = this.querySelector('#access-list');
    list.replaceChildren(...this.#items.map(itemOf));
    this.querySelector('#access-empty').hidden = this.#items.length > 0;
    const hasMore = this.#items.length < this.#total;
    this.querySelector('#access-more').hidden = !hasMore;
    this.#paintBusy();
  }

  #paintBusy() {
    if (!this.#mounted) return;
    for (const node of this.querySelectorAll('button, textarea, input')) {
      node.disabled = this.#busy;
    }
    this.querySelector('#access-copy').disabled = !this.#account;
  }

  #submit = (event) => {
    const form = event.target;
    if (form.id !== 'access-request') return;
    event.preventDefault();
    const note = `${new FormData(form).get('note') ?? ''}`.trim();
    emit(this, 'xxii-access-request', { note });
  };

  #click = ({ target }) => {
    const button = target.closest('button');
    if (!button) return;
    if (button.id === 'access-more') {
      emit(this, 'xxii-access-more', this.#items.length);
      return;
    }
    if (button.id === 'access-copy') {
      emit(this, 'xxii-access-copy', this.#account);
      return;
    }
    const { action, user } = button.dataset;
    if (!action || !user) return;
    const item = button.closest('.access-item');
    const reason = item?.querySelector('.access-reason')?.value.trim() ?? '';
    emit(this, 'xxii-access-decide', { action, userId: user, reason });
  };

  #change = ({ target }) => {
    if (target.id !== 'access-filter') return;
    emit(this, 'xxii-access-filter', target.value);
  };
}

globalThis.customElements.define('xxii-settings-access', AccessPage);
