import { dateOf, element, emit, optionOf } from './view.js';

const NOTE_LIMIT = 500;

const STATE_TEXT = {
  unknown: 'This node has not accepted your account yet',
  requested: 'Your request waits for an administrator of this node',
  refused: 'An administrator of this node refused your request',
  withdrawn: 'This node no longer serves your account',
  accepted: 'This node serves your account',
};

const ACCESS_TEXT = {
  public:
    'Public node: before acceptance you can read its open chats and feeds',
  private: 'Private node: nothing is available before acceptance',
};

const ITEM_STATES = {
  requested: 'Requested',
  accepted: 'Accepted',
  refused: 'Refused',
  withdrawn: 'Withdrawn',
};

const FILTERS = [
  ['', 'All accounts'],
  ['requested', 'Requests'],
  ['accepted', 'Accepted'],
  ['refused', 'Refused'],
  ['withdrawn', 'Withdrawn'],
];

const ACTIONS = {
  requested: [
    ['accept', 'Accept'],
    ['refuse', 'Refuse'],
  ],
  refused: [['accept', 'Accept']],
  withdrawn: [['accept', 'Accept again']],
  accepted: [['withdraw', 'Withdraw']],
};

const markup = `
<h3 class="settings-group">THIS NODE</h3>
<div class="access-panel">
  <span class="row-label" id="access-state"></span>
  <span class="row-note" id="access-mode"></span>
  <span class="row-note" id="access-until" hidden></span>
  <span class="row-note" id="access-reason" hidden></span>
  <span class="row-note" id="access-note" hidden></span>
  <form id="access-request" class="access-form" hidden>
    <textarea name="note" rows="3" maxlength="${NOTE_LIMIT}"
      aria-label="Note for the administrator"
      placeholder="Who you are, for the administrator (optional)"></textarea>
    <button class="link-btn" type="submit">Ask for access</button>
  </form>
  <p class="row-note access-error" id="access-error" role="alert"></p>
</div>
<div class="row">
  <span class="row-text">
    <span class="row-label">Person ID</span>
    <span class="row-note">The operator names administrators by this ID</span>
  </span>
  <span class="row-field">
    <code id="access-person" class="id-preview"></code>
    <button id="access-copy" class="link-btn" type="button"
      aria-label="Copy full Person ID" disabled>
      Copy
    </button>
  </span>
</div>
<section id="access-admin" hidden>
  <header class="access-header">
    <h3 class="settings-group">ACCOUNTS</h3>
    <select id="access-filter" aria-label="Show accounts"></select>
  </header>
  <p class="row-note settings-note" id="access-empty" hidden>
    No accounts in this list
  </p>
  <ul class="access-list" id="access-list"></ul>
  <button id="access-more" class="link-btn" type="button" hidden>
    Show more
  </button>
</section>
`;

const decisionOf = (item) => {
  const at = item.at ? dateOf(item.at) : '';
  return [ITEM_STATES[item.state] ?? item.state, at].filter(Boolean).join(', ');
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
  head.append(element('span', 'row-note', decisionOf(item)), id);
  node.append(head);
  if (item.note) {
    node.append(element('p', 'access-quote', item.note));
  }
  if (item.reason) {
    node.append(element('p', 'row-note', `Reason: ${item.reason}`));
  }
  const actions = ACTIONS[item.state] ?? [];
  if (actions.length === 0) return node;
  const reason = element('input', 'access-reason');
  reason.type = 'text';
  reason.maxLength = NOTE_LIMIT;
  reason.placeholder = 'Reason for the person (optional)';
  reason.setAttribute('aria-label', 'Reason for the person');
  const buttons = element('div', 'access-actions');
  for (const [action, label] of actions) {
    buttons.append(actionButton(action, label, item.userId));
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
    const select = this.querySelector('#access-filter');
    for (const [value, label] of FILTERS) {
      select.append(optionOf(value, label));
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
    const access =
      STATE_TEXT[state] ?? 'Sign in to this node to see your access';
    const label = isAdministrator ? 'You administer this node' : access;
    this.querySelector('#access-state').textContent = label;
    this.#show('#access-mode', ACCESS_TEXT[view?.access] ?? '');
    const until = view?.until ? dateOf(view.until) : '';
    const keep = until
      ? `Until ${until} you can download your data. ` +
        'Writing, calls and the relay are closed.'
      : '';
    this.#show('#access-until', keep);
    const reason = view?.reason ? `Reason: ${view.reason}` : '';
    this.#show('#access-reason', isAdministrator ? '' : reason);
    const isWaiting = state === 'requested' && view?.note;
    this.#show('#access-note', isWaiting ? `Your note: ${view.note}` : '');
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
