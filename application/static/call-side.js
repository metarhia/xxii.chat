import { createIcon } from './icons.js';
import { formatList, t } from './locale.js';
import { element, inlineStep } from './view.js';

const TABS = ['chat', 'people', 'record', 'studio'];

const LABELS = {
  chat: 'call.side.chat',
  people: 'call.side.people',
  record: 'call.side.record',
  studio: 'call.side.studio',
};

const labelOf = (name) => t(LABELS[name]);

const createTab = (name) => {
  const tab = element('button', `call-tab call-tab-${name}`);
  tab.type = 'button';
  tab.dataset.tab = name;
  tab.setAttribute('role', 'tab');
  tab.setAttribute('aria-selected', 'false');
  const label = element('span', 'call-tab-label');
  label.textContent = labelOf(name);
  const badge = element('span', 'call-tab-badge hidden');
  tab.append(label, badge);
  return tab;
};

const createClose = () => {
  const close = element('button', 'call-tabs-close');
  close.type = 'button';
  close.dataset.action = 'close-sheet';
  close.title = t('call.side.close');
  close.setAttribute('aria-label', t('call.side.close'));
  close.textContent = '×';
  return close;
};

const createSearch = () => {
  const search = element('button', 'call-tabs-search hidden');
  search.type = 'button';
  search.dataset.action = 'search-chat';
  search.title = t('call.side.search.hint');
  search.setAttribute('aria-label', t('call.side.search'));
  search.setAttribute('aria-pressed', 'false');
  search.append(createIcon('search'));
  return search;
};

const createTabs = (hasStudio) => {
  const tabs = element('div', 'call-tabs');
  const list = element('div', 'call-tablist');
  list.setAttribute('role', 'tablist');
  list.setAttribute('aria-label', t('call.side.panels'));
  const names = hasStudio ? TABS : TABS.filter((name) => name !== 'studio');
  list.append(...names.map(createTab));
  tabs.append(list, createSearch(), createClose());
  return tabs;
};

const createSideBar = (...controls) => {
  const bar = element('footer', 'side-bar');
  bar.append(...controls);
  return bar;
};

const createSideBody = (...children) => {
  const body = element('div', 'side-body');
  body.append(...children);
  return body;
};

const tabsOf = (side) => Array.from(side.querySelectorAll('.call-tab'));

const stepTab = (side, tab, step) => {
  const tabs = tabsOf(side);
  const index = tabs.indexOf(tab);
  if (index === -1) return null;
  return tabs[(index + step + tabs.length) % tabs.length];
};

const TAB_STEPS = { ArrowRight: 1, ArrowLeft: -1 };

const nextTab = (side, event) => {
  const tab = event.target.closest('.call-tab');
  const step = TAB_STEPS[event.key];
  if (!tab || !step) return null;
  return stepTab(side, tab, inlineStep(tab, step));
};

const paintBadge = (tab, text, isAlert = false) => {
  const badge = tab.querySelector('.call-tab-badge');
  badge.textContent = text;
  badge.classList.toggle('hidden', text === '');
  badge.classList.toggle('alert', isAlert);
};

const nameOf = (name, state) => {
  const parts = [labelOf(name)];
  if (state.badge !== '') parts.push(state.note || state.badge);
  return formatList(parts);
};

const paintTab = (tab, shown, state) => {
  const name = tab.dataset.tab;
  const isShown = name === shown;
  tab.setAttribute('aria-selected', `${isShown}`);
  tab.tabIndex = isShown || (shown === '' && name === 'chat') ? 0 : -1;
  tab.classList.toggle('open', isShown);
  paintBadge(tab, state.badge, state.alert);
  tab.setAttribute('aria-label', nameOf(name, state));
};

const paintSearch = (side, shown, isSearching) => {
  const search = side.querySelector('.call-tabs-search');
  search.classList.toggle('hidden', shown !== 'chat');
  search.classList.toggle('active', isSearching);
  search.setAttribute('aria-pressed', `${isSearching}`);
};

const TAG = 'xxii-call-side';

const registerSide = () => {
  const registry = globalThis.customElements;
  if (registry.get(TAG)) return;

  class CallSide extends globalThis.HTMLElement {
    connectedCallback() {
      this.addEventListener('keydown', this.#onKey);
    }

    disconnectedCallback() {
      this.removeEventListener('keydown', this.#onKey);
    }

    paint(shown, states, isSearching) {
      for (const tab of tabsOf(this)) {
        paintTab(tab, shown, states[tab.dataset.tab]);
      }
      paintSearch(this, shown, isSearching);
    }

    get people() {
      return this.querySelector('xxii-call-people');
    }

    get record() {
      return this.querySelector('xxii-call-record');
    }

    get studio() {
      return this.querySelector('xxii-studio-panel');
    }

    focusClose() {
      this.querySelector('.call-tabs-close')?.focus();
    }

    #onKey = (event) => {
      const tab = nextTab(this, event);
      if (!tab) return;
      event.preventDefault();
      tab.focus();
      const detail = tab.dataset.tab;
      this.dispatchEvent(new CustomEvent('xxii-call-tab-select', { detail }));
    };
  }
  registry.define(TAG, CallSide);
};

const createSide = (hasStudio, ...panes) => {
  registerSide();
  const side = element(TAG, 'call-side');
  side.append(createTabs(hasStudio), ...panes);
  return side;
};

export { createSide, createSideBar, createSideBody };
