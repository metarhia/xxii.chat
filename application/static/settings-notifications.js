import { ringGainOf } from './app-settings.js';
import { t } from './locale.js';
import { fill } from './locale-view.js';
import { createCaption, createSwitch, createRange } from './settings-rows.js';
import { createSaved } from './settings-rows.js';
import { testRing } from './ringtone.js';
import { element as create, button as createButton } from './view.js';
import { paintRange } from './view.js';

const KEY = 'notify';
const FAILED_MS = 3000;

const template = document.createElement('template');
template.innerHTML = `
  <h3 class="settings-group"
    data-t="settings.notifications.permission.group"></h3>
  <div class="settings-rows" data-group="permission"></div>
  <h3 class="settings-group"
    data-t="settings.notifications.calls.group"></h3>
  <div class="settings-rows" data-group="calls"></div>
  <h3 class="settings-group"
    data-t="settings.notifications.messages.group"></h3>
  <div class="settings-rows" data-group="messages"></div>
  <p class="settings-note" data-t="settings.notifications.messages.note"></p>
  <h3 class="settings-group"
    data-t="settings.notifications.incall.group"></h3>
  <div class="settings-rows" data-group="incall"></div>
`;

const STATES = {
  granted: 'settings.notifications.permission.granted',
  default: 'settings.notifications.permission.default',
  denied: 'settings.notifications.permission.denied',
  unsupported: 'settings.notifications.permission.unsupported',
};

const SWITCHES = {
  ring: ['ring', false],
  notifyCalls: ['notifyCalls', true],
  notifyDirect: ['notifyDirect', true],
  notifyReplies: ['notifyReplies', true],
  notifyText: ['notifyText', false],
  callToasts: ['callToasts', false],
};

const GROUPS = {
  calls: ['ring', 'volume', 'notifyCalls'],
  messages: ['notifyDirect', 'notifyReplies', 'notifyText'],
  incall: ['callToasts'],
};

const permissionOf = () => globalThis.Notification?.permission ?? 'unsupported';

const askPermission = () => {
  const Notify = globalThis.Notification;
  if (typeof Notify?.requestPermission !== 'function') return Promise.resolve();
  try {
    return Promise.resolve(Notify.requestPermission()).catch(() => undefined);
  } catch {
    return Promise.resolve();
  }
};

const createRow = (caption, note, ...controls) => {
  const row = create('label', 'row');
  const field = create('span', 'row-field');
  field.append(...controls);
  row.append(createCaption(caption, note), field);
  return row;
};

class NotificationsPage extends globalThis.HTMLElement {
  #lifetime = null;
  #settings = null;
  #timer = 0;

  set settings(settings) {
    this.#settings = settings;
    this.#paintSettings();
    this.refreshPermission();
  }

  connectedCallback() {
    if (this.#lifetime || !this.isConnected) return;
    if (!this.status) this.#mount();
    this.#lifetime = new AbortController();
    const { signal } = this.#lifetime;
    this.addEventListener('change', this.#change, { signal });
    this.addEventListener('input', this.#slide, { signal });
    this.allow.addEventListener('click', this.#request, { signal });
    this.test.addEventListener('click', this.#ring, { signal });
    this.#watchPermission(signal);
    this.refreshPermission();
    this.#paintSettings();
  }

  disconnectedCallback() {
    if (!this.#lifetime) return;
    this.#lifetime.abort();
    this.#lifetime = null;
    clearTimeout(this.#timer);
    this.failed.textContent = '';
  }

  #mount() {
    this.append(template.content.cloneNode(true));
    fill(this);
    this.status = create('span', 'row-value');
    this.allow = createButton(t('settings.notifications.allow'));
    this.volume = createRange('ringVolume', KEY);
    this.percent = create('span', 'row-value');
    this.test = createButton(t('settings.notifications.test'));
    this.failed = createSaved();
    this.switches = new Map();
    this.notes = new Map();
    const permission = create('div', 'row');
    const caption = createCaption(
      t('settings.notifications.permission'),
      t('settings.notifications.permission.note'),
    );
    this.permissionNote = caption.querySelector('.row-note');
    permission.append(caption);
    const state = create('span', 'row-field');
    state.append(this.status, this.allow);
    permission.append(state);
    this.querySelector('[data-group="permission"]').append(permission);
    for (const group in GROUPS) {
      const rows = GROUPS[group].map((name) => this.#createRow(name));
      this.querySelector(`[data-group="${group}"]`).append(...rows);
    }
  }

  #createRow(name) {
    if (name === 'volume') {
      const row = createRow(
        t('settings.notifications.volume'),
        '',
        this.volume,
      );
      row.classList.add('row-volume');
      const field = row.querySelector('.row-field');
      field.append(this.percent, this.failed, this.test);
      return row;
    }
    const [key] = SWITCHES[name];
    const caption = t(`settings.notifications.${key}`);
    const note = t(`settings.notifications.${key}.note`);
    const control = createSwitch(name, KEY);
    const row = createRow(caption, note, control);
    this.switches.set(name, control);
    this.notes.set(name, row.querySelector('.row-note'));
    return row;
  }

  #watchPermission(signal) {
    const permissions = globalThis.navigator?.permissions;
    if (typeof permissions?.query !== 'function') return;
    permissions
      .query({ name: 'notifications' })
      .then((status) => {
        if (signal.aborted) return;
        status.addEventListener('change', () => this.refreshPermission(), {
          signal,
        });
        this.refreshPermission();
      })
      .catch(() => undefined);
  }

  #change = ({ target }) => {
    const { dataset, checked } = target;
    const name = dataset?.[KEY];
    if (this.switches.get(name) !== target) return;
    this.#emit(name, checked);
    if (checked && SWITCHES[name][1]) this.#request();
  };

  #slide = ({ target }) => {
    if (target !== this.volume) return;
    paintRange(target);
    this.#emit('ringVolume', Number(target.value));
  };

  #emit(name, value) {
    this.dispatchEvent(
      new globalThis.CustomEvent('xxii-notifications-change', {
        detail: { name, value },
        bubbles: true,
        composed: true,
      }),
    );
  }

  #request = () => {
    const signal = this.#lifetime?.signal;
    if (!signal || permissionOf() !== 'default') return;
    askPermission().then(() => {
      if (!signal.aborted) this.refreshPermission();
    });
  };

  #ring = () => {
    if (!this.#settings) return;
    const { signal } = this.#lifetime;
    const peak = ringGainOf(this.#settings.ringVolume);
    testRing(peak).catch(() => {
      if (signal.aborted) return;
      this.failed.textContent = t('settings.notifications.sound.unavailable');
      clearTimeout(this.#timer);
      this.#timer = setTimeout(() => {
        this.failed.textContent = '';
      }, FAILED_MS);
    });
  };

  refreshPermission() {
    if (!this.#lifetime) return;
    const permission = permissionOf();
    const isMissing = permission !== 'granted';
    this.status.textContent = t(STATES[permission]);
    this.allow.hidden = permission !== 'default';
    const isBlocked = permission === 'denied';
    const text = isBlocked
      ? t('settings.notifications.permission.blocked')
      : t('settings.notifications.permission.note');
    this.permissionNote.textContent = text;
    for (const [name, note] of this.notes) {
      const needsPermission = SWITCHES[name][1] && isMissing;
      note.textContent = needsPermission
        ? t('settings.notifications.permission.needs')
        : t(`settings.notifications.${SWITCHES[name][0]}.note`);
    }
  }

  #paintSettings() {
    const settings = this.#settings;
    if (!this.#lifetime || !settings) return;
    for (const [name, control] of this.switches) {
      control.checked = settings[name];
    }
    this.volume.value = String(settings.ringVolume);
    paintRange(this.volume);
    this.percent.textContent = t('settings.notifications.volume.percent', {
      count: settings.ringVolume,
    });
    this.volume.disabled = !settings.ring;
  }
}

globalThis.customElements.define(
  'xxii-settings-notifications',
  NotificationsPage,
);
