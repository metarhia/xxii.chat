import { t } from './locale.js';

const CHANGES = {
  accepted: ['access.changed.accepted', 'info'],
  refused: ['access.changed.refused', 'warning'],
  withdrawn: ['access.changed.withdrawn', 'warning'],
};

const DONE = {
  accept: 'access.done.accept',
  refuse: 'access.done.refuse',
  withdraw: 'access.done.withdraw',
};

const ERRORS = {
  'admission/administrator': 'error.access.administrator',
  'admission/busy': 'error.access.busy',
  'admission/forbidden': 'error.access.forbidden',
  'admission/rate': 'error.access.rate',
  'admission/state': 'error.access.state',
  'auth/required': 'settings.access.signin',
};

class AccessView {
  #api = null;
  #view = null;
  #filter = '';
  #items = [];
  #page = null;
  #notice = null;
  #notify = null;
  #report = null;
  #account = null;

  constructor({ page, notice, open, notify, report, account, copy }) {
    this.#page = page;
    this.#notice = notice;
    this.#notify = notify;
    this.#report = report;
    this.#account = account;
    page.account = account() ?? '';
    notice.addEventListener('xxii-access-open', () => open());
    page.addEventListener('xxii-access-copy', ({ detail }) => copy(detail));
    page.addEventListener('xxii-access-request', ({ detail }) => {
      this.#run(() => this.request(detail.note));
    });
    page.addEventListener('xxii-access-decide', ({ detail }) => {
      this.#run(() => this.decide(detail));
    });
    page.addEventListener('xxii-access-filter', ({ detail }) => {
      this.#filter = detail;
      this.#run(() => this.list(0));
    });
    page.addEventListener('xxii-access-more', ({ detail }) => {
      this.#run(() => this.list(detail));
    });
  }

  #changed = () => {
    this.refresh().catch((error) => this.#report(error));
  };

  get isAdministrator() {
    return this.#view?.administrator === true;
  }

  get isUnserved() {
    const view = this.#view;
    if (view === null || view.administrator === true) return false;
    return view.state !== 'accepted';
  }

  bind(api) {
    if (this.#api !== api) {
      this.#api?.off('changed', this.#changed);
      this.#api = api ?? null;
      this.#api?.on('changed', this.#changed);
    }
    this.#changed();
  }

  async #run(task) {
    this.#page.busy = true;
    this.#page.error = '';
    try {
      await task();
    } catch (error) {
      this.#page.error = t(ERRORS[error?.code] ?? 'error.app.request');
    } finally {
      this.#page.busy = false;
    }
  }

  #show(view) {
    const previous = this.#view;
    this.#view = view;
    this.#page.view = view;
    this.#notice.paint(view.administrator ? 'accepted' : view.state);
    const isChanged = previous !== null && previous.state !== view.state;
    const change = isChanged ? CHANGES[view.state] : undefined;
    if (change) this.#notify(t(change[0]), change[1]);
  }

  reset() {
    this.#view = null;
    this.#items = [];
    this.#page.view = null;
    this.#page.account = '';
    this.#page.accounts = { items: [], total: 0 };
    this.#notice.paint('');
  }

  async refresh() {
    this.#page.account = this.#account() ?? '';
    const api = this.#api;
    if (!api) return;
    const view = await api.state().catch(() => null);
    if (api !== this.#api || view === null) return;
    this.#show(view);
    if (view.administrator) await this.list(0);
  }

  async request(note) {
    const api = this.#api;
    if (!api) return;
    const view = await api.request({ note });
    if (api !== this.#api) return;
    this.#page.done();
    this.#show(view);
  }

  async list(after) {
    const api = this.#api;
    if (!api || !this.#view?.administrator) return;
    const state = this.#filter;
    const { items, total } = await api.list({ after, state });
    if (api !== this.#api || state !== this.#filter) return;
    this.#items = after === 0 ? items : this.#items.concat(items);
    this.#page.accounts = { items: this.#items, total };
  }

  async decide({ action, userId, reason }) {
    const api = this.#api;
    if (!api || !DONE[action]) return;
    await api[action]({ userId, reason });
    this.#notify(t(DONE[action]), 'info');
    if (api === this.#api) await this.list(0);
  }
}

export { AccessView };
