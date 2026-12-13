import { estimate, usageSize, usageTotal } from './storage-usage.js';
import { sizeText } from './recording-files.js';
import { askConfirm } from './confirm-dialog.js';
import { createRow, createSwitch } from './settings-rows.js';
import { plural, element as create, button as createButton } from './view.js';

const COUNTING = 'counting…';
const UNAVAILABLE = 'Could not measure local files';
const KEEP_NOTE = 'Asks the browser not to clear this data';
const KEPT_NOTE = `The browser keeps this site's data`;
const DECLINED_NOTE =
  'The browser declined; it keeps data of installed or often used sites';
const UNSUPPORTED_NOTE = 'Not supported in this browser';
const BUSY_TITLE = 'Allowed only while not recording';
const NO_RECORDINGS = 'No recordings in this browser';
const BUSY_KINDS = ['delete', 'wipe'];

const CLEAR_TEXT =
  'Messages come back from the server and online peers. Files only this ' +
  'browser has may be lost. Archived history, recordings and settings stay.';
const OFFLINE_TEXT = 'You are offline: nothing comes back until you reconnect.';
const RESET_TEXT =
  'Device-local hardware and network preferences go back to their defaults. ' +
  'Shared preferences remain available across linked devices.';
const RESET_KEPT_TEXT =
  'Your nick, Person ID, drafts, read marks, sidebar pins, and streaming ' +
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
const WIPE_OTHERS_TEXT =
  'Data that exists only here is lost. Linked devices keep their data and ' +
  'still list this device until the managing device revokes it.';
const WIPE_OFFLINE_TEXT =
  'You are offline: the app cannot load again until you reconnect.';

const template = document.createElement('template');
template.innerHTML = `
  <h3 class="settings-group">USAGE</h3>
  <div class="settings-rows" data-group="usage"></div>
  <h3 class="settings-group">DANGER ZONE</h3>
  <div class="settings-rows danger-zone" data-group="danger"></div>
`;

const createUsage = () => {
  const box = create('div', 'usage');
  const bar = create('div', 'usage-bar');
  const summary = create('div', 'usage-summary');
  const text = create('p', 'usage-text');
  const available = create('p', 'usage-available');
  bar.setAttribute('role', 'img');
  const details = create('div', 'usage-details');
  const sizes = create('dl');
  text.setAttribute('role', 'status');
  available.setAttribute('role', 'status');
  available.hidden = true;
  summary.append(text, available);
  details.append(sizes);
  box.append(bar, summary, details);
  return { box, bar, text, available, sizes };
};

const usageEntry = (row) => {
  const entry = create('div', 'usage-entry');
  entry.dataset.part = row.key;
  entry.append(create('dt', '', row.label), create('dd', '', usageSize(row)));
  return entry;
};

const recordingsText = (count) => plural(count, 'recording', 'recordings');

const wipeText = (host) =>
  `Everything this browser keeps for ${host} is deleted: messages, files, ` +
  'recordings, account keys, settings, cookies and files the app does not ' +
  'know. XXII Chat then starts as a new install.';

const dialogOf = (kind, { count, bytes, isOffline, host }) => {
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
  if (kind === 'wipe') {
    const lines = [wipeText(host), WIPE_OTHERS_TEXT];
    if (isOffline) lines.push(WIPE_OFFLINE_TEXT);
    return { title: 'Clear all data?', lines, action: 'clear all' };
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
  #details = null;
  #measuringFiles = false;
  isCounting = false;
  isPersisted = false;
  isDeclined = false;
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
      wipe: createButton('clear all'),
    };
    this.rows = {
      clear: createRow(
        'Clear messages and files',
        'Clears local copies of hosted messages and attachments. ' +
          'Messages can sync back.',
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
        'Device leaves with new keys; others keep data and must revoke its ' +
          'old identity',
        this.buttons.identity,
      ),
      wipe: createRow(
        'Clear all data on this device',
        'Deletes everything this site keeps in this browser',
        this.buttons.wipe,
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
      this.rows.wipe,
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
    this.#measuringFiles = false;
  }

  async #measure() {
    this.#walk?.abort();
    this.#walk = new AbortController();
    const { signal } = this.#walk;
    this.isCounting = true;
    this.#measuringFiles = true;
    this.#details = null;
    this.usage.sizes.replaceChildren();
    this.usage.bar.replaceChildren();
    this.usage.available.hidden = true;
    this.paint();
    const counting = this.#hooks
      .measureRecordings()
      .catch(() => ({ count: 0, bytes: 0 }));
    this.#refreshPersisted(signal);
    this.#measureAvailable(signal);
    const measuring = this.#measureDetails(signal);
    const { count, bytes } = await counting;
    if (signal.aborted) return;
    this.sizes = { recordings: bytes };
    this.count = count;
    this.paintDanger();
    await measuring;
    if (signal.aborted) return;
    this.isCounting = false;
    this.paint();
  }

  async #measureAvailable(signal) {
    const reported = await estimate();
    if (signal.aborted || !reported?.quota) return;
    const { usage, quota } = reported;
    const { available } = this.usage;
    const remaining = Math.max(0, quota - usage);
    available.textContent = `${sizeText(remaining)} available (estimate)`;
    available.hidden = false;
  }

  async #measureDetails(signal) {
    const { bar, sizes } = this.usage;
    const rows = await this.#hooks.storageDetails(signal).catch(() => null);
    if (signal.aborted) return;
    if (rows?.length > 0) {
      sizes.replaceChildren(...rows.map(usageEntry));
      bar.replaceChildren(
        ...rows.map(({ key }) => {
          const segment = create('span');
          segment.dataset.part = key;
          return segment;
        }),
      );
    }
    this.#details = rows;
    this.#measuringFiles = false;
    this.paintUsage();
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
    const host = globalThis.location.host;
    return { count, bytes, isOffline: this.#hooks.isOffline(), host };
  }

  async #confirm(kind, signal) {
    if (!this.#hooks || this.#pending) return;
    if (BUSY_KINDS.includes(kind) && this.#hooks.isRecording()) return;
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
    const { bar, text } = this.usage;
    const rows = this.#details ?? [];
    const total = usageTotal(rows);
    const measured = total.bytes;
    for (const [index, span] of [...bar.children].entries()) {
      span.style.width = `${((rows[index].bytes ?? 0) / measured) * 100}%`;
    }
    bar.hidden = measured === 0;
    if (this.#measuringFiles) text.textContent = 'Measuring local files…';
    else if (this.#details === null) text.textContent = UNAVAILABLE;
    else text.textContent = `Local files · ${usageSize(total)}`;
    bar.setAttribute('aria-label', text.textContent);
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
    this.buttons.wipe.disabled = this.#pending === 'wipe' || isRecording;
    this.buttons.wipe.title = isRecording ? BUSY_TITLE : '';
  }

  paint() {
    if (!this.#hooks || !this.#lifetime) return;
    this.paintUsage();
    this.paintKeep();
    this.paintDanger();
  }
}

globalThis.customElements.define('xxii-settings-storage', StoragePage);
