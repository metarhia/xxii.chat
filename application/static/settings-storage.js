import { PARTS, estimate, breakdownOf } from './storage-usage.js';
import { sharesOf, usageText, partTexts, partsText } from './storage-usage.js';
import { sizeText } from './recording-files.js';
import { askConfirm } from './confirm-dialog.js';
import { createRow, createSwitch } from './settings-rows.js';
import { plural, element as create, button as createButton } from './view.js';

const COUNTING = 'counting…';
const UNAVAILABLE = 'Storage usage is unavailable in this browser';
const KEEP_NOTE = 'Asks the browser not to clear this data';
const KEPT_NOTE = `The browser keeps this site's data`;
const DECLINED_NOTE =
  'The browser declined; it keeps data of installed or often used sites';
const UNSUPPORTED_NOTE = 'Not supported in this browser';
const BUSY_TITLE = 'Allowed only while not recording';
const NO_RECORDINGS = 'No recordings in this browser';

const CLEAR_TEXT =
  'Messages come back from the server and online peers. Files only this ' +
  'browser has may be lost. Archived history, recordings and settings stay.';
const OFFLINE_TEXT = 'You are offline: nothing comes back until you reconnect.';
const RESET_TEXT =
  'Device-local hardware and network preferences go back to their defaults. ' +
  'Shared preferences remain available across linked devices.';
const RESET_KEPT_TEXT =
  'Your nick, peer id, drafts, read marks, sidebar pins, and streaming ' +
  'destinations stay.';
const SYNCED_TEXT =
  'Theme, text size, notifications, call settings and participant volumes ' +
  'go back to their defaults on every linked device that receives them. ' +
  'Devices that do not receive settings keep theirs.';
const IDENTITY_TEXT =
  'This device gets new signing and encryption keys and a new account of ' +
  'its own. The old device id is never used again. Messages, files, ' +
  'recordings and settings stay on this device.';
const IDENTITY_OTHERS_TEXT =
  'If this device was linked to others, they keep everything they have ' +
  'and still list the old device until the managing device revokes it. ' +
  'Nothing is deleted or wiped there.';

const template = document.createElement('template');
template.innerHTML = `
  <h3 class="settings-group">USAGE</h3>
  <div class="settings-rows" data-group="usage"></div>
  <h3 class="settings-group">DANGER ZONE</h3>
  <div class="settings-rows danger-zone" data-group="danger"></div>
`;

const createBar = () => {
  const bar = create('div', 'usage-bar');
  bar.setAttribute('role', 'img');
  for (const [name] of PARTS) {
    const part = create('span');
    part.dataset.part = name;
    bar.append(part);
  }
  return bar;
};

const createUsage = () => {
  const box = create('div', 'usage');
  const bar = createBar();
  const text = create('p', 'usage-text');
  const parts = create('p', 'usage-parts');
  text.setAttribute('role', 'status');
  box.append(bar, text, parts);
  return { box, bar, text, parts };
};

const createLegend = (breakdown) =>
  partTexts(breakdown).map(({ name, text }) => {
    const part = create('span', 'usage-part', text);
    part.dataset.part = name;
    return part;
  });

const recordingsText = (count) => plural(count, 'recording', 'recordings');

const dialogOf = (kind, { count, bytes, isOffline }) => {
  if (kind === 'clear') {
    const lines = [CLEAR_TEXT];
    if (isOffline) lines.push(OFFLINE_TEXT);
    return { title: 'Clear messages and files?', lines, action: 'clear' };
  }
  if (kind === 'delete') {
    const line =
      `${recordingsText(count)} (${sizeText(bytes)}) ` +
      'will be deleted from this browser. Exported copies are kept.';
    return { title: 'Delete recordings?', lines: [line], action: 'delete' };
  }
  if (kind === 'synced') {
    const lines = [SYNCED_TEXT, RESET_KEPT_TEXT];
    return { title: 'Reset settings on all devices?', lines, action: 'reset' };
  }
  if (kind === 'identity') {
    const lines = [IDENTITY_TEXT, IDENTITY_OTHERS_TEXT];
    return { title: 'Reset device identity?', lines, action: 'reset' };
  }
  return {
    title: 'Reset settings?',
    lines: [RESET_TEXT, RESET_KEPT_TEXT],
    action: 'reset',
  };
};

class StoragePage extends globalThis.HTMLElement {
  #hooks = null;
  #lifetime = null;
  #walk = null;
  #visible = false;
  #pending = '';
  isCounting = false;
  isPersisted = false;
  isDeclined = false;
  estimate = null;
  sizes = null;
  count = 0;
  usage = null;

  set hooks(hooks) {
    this.#hooks = hooks;
    this.paint();
    this.#start();
  }

  set visible(isVisible) {
    this.#visible = isVisible;
    if (isVisible) this.#start();
    else this.#stop();
  }

  get isActive() {
    return this.#walk !== null;
  }

  connectedCallback() {
    if (this.#lifetime) return;
    if (!this.usage) this.#mount();
    this.#lifetime = new AbortController();
    const { signal } = this.#lifetime;
    this.keep.addEventListener('change', () => this.#persist(signal), {
      signal,
    });
    for (const kind in this.buttons) {
      const action = () => this.#confirm(kind, signal);
      this.buttons[kind].addEventListener('click', action, { signal });
    }
    this.paint();
    this.#start();
  }

  disconnectedCallback() {
    this.#lifetime?.abort();
    this.#lifetime = null;
    this.#stop();
  }

  #mount() {
    this.append(template.content.cloneNode(true));
    this.usage = createUsage();
    this.keep = createSwitch('keep');
    this.keepRow = createRow(
      'Keep data when the device is low on space',
      KEEP_NOTE,
      this.keep,
    );
    this.buttons = {
      clear: createButton('clear'),
      delete: createButton('delete'),
      reset: createButton('reset'),
      synced: createButton('reset'),
      identity: createButton('reset'),
    };
    this.rows = {
      clear: createRow(
        'Clear messages and files',
        'Removes the local copy on this device; messages come back from the ' +
          'server and online peers, other devices keep theirs',
        this.buttons.clear,
      ),
      delete: createRow(
        'Delete recordings in this browser',
        COUNTING,
        this.buttons.delete,
      ),
      reset: createRow(
        'Reset settings',
        'Only the preferences on this device go back to defaults; other ' +
          'devices keep theirs',
        this.buttons.reset,
      ),
      synced: createRow(
        'Reset settings on all devices',
        'Preferences on every linked device go back to defaults',
        this.buttons.synced,
      ),
      identity: createRow(
        'Reset device identity',
        'This device leaves its account with new keys; other devices ' +
          'keep their data and must revoke the old device',
        this.buttons.identity,
      ),
    };
    this.rows.synced.hidden = true;
    this.rows.identity.hidden = true;
    this.querySelector('[data-group="usage"]').append(
      this.usage.box,
      this.keepRow,
    );
    this.querySelector('[data-group="danger"]').append(
      this.rows.clear,
      this.rows.delete,
      this.rows.reset,
      this.rows.synced,
      this.rows.identity,
    );
  }

  #start() {
    if (!this.#visible || !this.#hooks || !this.#lifetime || this.isActive) {
      return;
    }
    this.#measure();
  }

  #stop() {
    this.#walk?.abort();
    this.#walk = null;
    this.isCounting = false;
  }

  async #measure() {
    this.#walk?.abort();
    this.#walk = new AbortController();
    const { signal } = this.#walk;
    this.isCounting = true;
    this.paint();
    const storage = globalThis.navigator?.storage;
    const counting = this.#hooks
      .measureRecordings()
      .catch(() => ({ count: 0, bytes: 0 }));
    this.#refreshPersisted(signal);
    const sizeEstimate = await estimate(storage);
    if (signal.aborted) return;
    this.estimate = sizeEstimate;
    this.paint();
    const { count, bytes } = await counting;
    if (signal.aborted) return;
    this.sizes = { recordings: bytes };
    this.count = count;
    this.isCounting = false;
    this.paint();
  }

  async #refreshPersisted(signal) {
    const storage = globalThis.navigator?.storage;
    let persisted;
    try {
      persisted = await storage.persisted();
    } catch {
      persisted = false;
    }
    if (signal.aborted) return;
    this.isPersisted = persisted;
    this.paint();
  }

  async #persist(signal) {
    const storage = globalThis.navigator?.storage;
    this.isDeclined = false;
    if (this.keep.checked) {
      let persisted;
      try {
        persisted = await storage.persist();
      } catch {
        persisted = false;
      }
      if (signal.aborted) return;
      this.isPersisted = persisted;
      this.isDeclined = !persisted;
      if (persisted && this.isActive) this.#measure();
    }
    this.paint();
  }

  #context() {
    const bytes = this.sizes?.recordings ?? 0;
    const { count } = this;
    return { count, bytes, isOffline: this.#hooks.isOffline() };
  }

  async #confirm(kind, signal) {
    if (!this.#hooks || this.#pending) return;
    if (kind === 'delete' && this.#hooks.isRecording()) return;
    const button = this.buttons[kind];
    this.#pending = kind;
    let confirmed;
    try {
      const answer = await askConfirm(dialogOf(kind, this.#context()));
      if (signal.aborted) return;
      confirmed = answer;
      if (!confirmed) return;
      button.disabled = true;
      await this.#hooks[kind]();
    } finally {
      this.#pending = '';
      if (confirmed && this.isActive) this.#measure();
      else this.paint();
      if (confirmed === false) button.focus();
    }
  }

  paintUsage() {
    const { box, bar, text, parts } = this.usage;
    const { sizes } = this;
    const hasData = this.estimate !== null || sizes !== null;
    const breakdown = breakdownOf({ ...this.estimate, sizes });
    const shares = sharesOf(breakdown);
    for (const span of bar.children) {
      span.style.width = `${shares[span.dataset.part]}%`;
    }
    box.classList.toggle('counting', this.isCounting);
    if (!hasData) {
      text.textContent = UNAVAILABLE;
      parts.replaceChildren();
      return void bar.removeAttribute('aria-label');
    }
    const total = this.estimate?.usage ?? breakdown.total;
    text.textContent = usageText({ total, quota: breakdown.quota });
    if (sizes === null) {
      parts.textContent = COUNTING;
      return void bar.setAttribute('aria-label', text.textContent);
    }
    parts.replaceChildren(...createLegend(breakdown));
    const label = `${text.textContent}. ${partsText(breakdown)}`;
    bar.setAttribute('aria-label', label);
  }

  paintKeep() {
    const storage = globalThis.navigator?.storage;
    const canPersist = typeof storage?.persist === 'function';
    const note = this.keepRow.querySelector('.row-note');
    this.keep.checked = this.isPersisted;
    this.keep.disabled = !canPersist || this.isPersisted;
    if (!canPersist) note.textContent = UNSUPPORTED_NOTE;
    else if (this.isPersisted) note.textContent = KEPT_NOTE;
    else note.textContent = this.isDeclined ? DECLINED_NOTE : KEEP_NOTE;
  }

  paintDanger() {
    const isRecording = this.#hooks.isRecording();
    const note = this.rows.delete.querySelector('.row-note');
    const button = this.buttons.delete;
    const bytes = this.sizes?.recordings ?? 0;
    if (this.isCounting && this.sizes === null) note.textContent = COUNTING;
    else if (this.count === 0) note.textContent = NO_RECORDINGS;
    else note.textContent = `${recordingsText(this.count)}, ${sizeText(bytes)}`;
    const isDeleting = this.#pending === 'delete';
    button.disabled = isDeleting || isRecording || this.count === 0;
    button.title = isRecording ? BUSY_TITLE : '';
    this.buttons.clear.disabled = this.#pending === 'clear';
    this.buttons.reset.disabled = this.#pending === 'reset';
    this.rows.synced.hidden = typeof this.#hooks.synced !== 'function';
    this.buttons.synced.disabled = this.#pending === 'synced';
    this.rows.identity.hidden = typeof this.#hooks.identity !== 'function';
    this.buttons.identity.disabled = this.#pending === 'identity';
  }

  paint() {
    if (!this.#hooks || !this.#lifetime) return;
    this.paintUsage();
    this.paintKeep();
    this.paintDanger();
  }
}

globalThis.customElements.define('xxii-settings-storage', StoragePage);
