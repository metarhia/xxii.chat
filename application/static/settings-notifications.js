import { ringGainOf } from './app-settings.js';
import { createCaption, createSwitch, createRange } from './settings-rows.js';
import { createSaved } from './settings-rows.js';
import { testRing } from './ringtone.js';
import { element as create, button as createButton } from './view.js';
import { paintRange } from './view.js';

const KEY = 'notify';
const NEEDS_TEXT = 'Needs the browser permission';
const BLOCKED_TEXT =
  'Allow notifications for this site in the site settings of the browser';
const PERMISSION_NOTE = 'Calls and messages while no tab is in front';
const FAILED_MS = 3000;

const template = document.createElement('template');
template.innerHTML = `
  <h3 class="settings-group">BROWSER PERMISSION</h3>
  <div class="settings-rows" data-group="permission"></div>
  <h3 class="settings-group">INCOMING CALLS</h3>
  <div class="settings-rows" data-group="calls"></div>
  <h3 class="settings-group">MESSAGES</h3>
  <div class="settings-rows" data-group="messages"></div>
  <p class="settings-note">
    Messages are notified only while no xxii.chat tab is visible
  </p>
  <h3 class="settings-group">IN CALLS</h3>
  <div class="settings-rows" data-group="incall"></div>
`;

const STATES = {
  granted: 'allowed',
  default: 'not asked',
  denied: 'blocked',
  unsupported: 'not supported',
};

const SWITCHES = {
  ring: ['Ringtone', 'Play a sound for an incoming call', false],
  notifyCalls: [
    'Notify when the tab is hidden',
    'Show a system notification for an incoming call',
    true,
  ],
  notifyDirect: ['Direct messages', 'Every new message in a direct chat', true],
  notifyReplies: ['Replies to me', 'Replies to your messages and posts', true],
  notifyText: [
    'Show message text',
    'Off shows New message instead of the text',
    false,
  ],
  callToasts: [
    'Join and leave toasts',
    'Shown for calls of up to 8 people',
    false,
  ],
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
    this.status = create('span', 'row-value');
    this.allow = createButton('allow');
    this.volume = createRange('ringVolume', KEY);
    this.percent = create('span', 'row-value');
    this.test = createButton('test');
    this.failed = createSaved();
    this.switches = new Map();
    this.notes = new Map();
    const permission = create('div', 'row');
    const caption = createCaption('Notifications', PERMISSION_NOTE);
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
      const row = createRow('Ringtone volume', '', this.volume);
      row.classList.add('row-volume');
      const field = row.querySelector('.row-field');
      field.append(this.percent, this.failed, this.test);
      return row;
    }
    const [caption, note] = SWITCHES[name];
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
    if (checked && SWITCHES[name][2]) this.#request();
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
      this.failed.textContent = 'sound is unavailable';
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
    this.status.textContent = STATES[permission];
    this.allow.hidden = permission !== 'default';
    const isBlocked = permission === 'denied';
    const text = isBlocked ? BLOCKED_TEXT : PERMISSION_NOTE;
    this.permissionNote.textContent = text;
    for (const [name, note] of this.notes) {
      const needsPermission = SWITCHES[name][2] && isMissing;
      note.textContent = needsPermission ? NEEDS_TEXT : SWITCHES[name][1];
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
    this.percent.textContent = `${settings.ringVolume}%`;
    this.volume.disabled = !settings.ring;
  }
}

globalThis.customElements.define(
  'xxii-settings-notifications',
  NotificationsPage,
);
