import { estimate, usageSize, usageTotal } from './storage-usage.js';
import { sizeText } from './recording-files.js';
import { usageEntry } from './dashboard.js';
import { askConfirm } from './confirm-dialog.js';
import { t } from './locale.js';
import { fill } from './locale-view.js';
import { createRow, createSwitch } from './settings-rows.js';
import { element as create, button as createButton } from './view.js';

const BUSY_KINDS = ['delete', 'wipe'];

const template = document.createElement('template');
template.innerHTML = `
  <h3 class="settings-group" data-t="settings.storage.usage.group"></h3>
  <div class="settings-rows" data-group="usage"></div>
  <h3 class="settings-group" data-t="settings.storage.danger.group"></h3>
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

const wipeText = (host) => t('settings.storage.wipe.line', { host });

const dialogOf = (kind, { count, bytes, isOffline, host }) => {
  if (kind === 'delete') {
    const line = t('settings.storage.delete.line', {
      count,
      size: sizeText(bytes),
    });
    return {
      title: t('settings.storage.delete.title'),
      lines: [line],
      action: t('settings.storage.delete.action'),
    };
  }
  if (kind === 'synced') {
    const lines = [
      t('settings.storage.synced.note'),
      t('settings.storage.reset.kept'),
    ];
    return {
      title: t('settings.storage.synced.title'),
      lines,
      action: t('settings.storage.reset.action'),
    };
  }
  if (kind === 'wipe') {
    const lines = [wipeText(host), t('settings.storage.wipe.others')];
    if (isOffline) lines.push(t('settings.storage.wipe.offline'));
    return {
      title: t('settings.storage.wipe.title'),
      lines,
      action: t('settings.storage.wipe.action'),
    };
  }
  if (kind === 'identity') {
    const lines = [
      t('settings.storage.identity.note'),
      t('settings.storage.identity.others'),
    ];
    return {
      title: t('settings.storage.identity.title'),
      lines,
      action: t('settings.storage.reset.action'),
    };
  }
  return {
    title: t('settings.storage.reset.title'),
    lines: [t('settings.storage.reset.note'), t('settings.storage.reset.kept')],
    action: t('settings.storage.reset.action'),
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
    this.retryHistory.addEventListener(
      'click',
      () => this.#hooks.history(true),
      { signal },
    );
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

  showHistory({ complete, total, problem }) {
    const note = this.historyRow.querySelector('.row-note');
    this.retryHistory.hidden = problem !== 'space';
    const params = { count: complete, total };
    if (problem === 'space') {
      note.textContent = t('settings.storage.history.space', params);
    } else if (problem === 'rewritten') {
      note.textContent = t('settings.storage.history.rewritten', params);
    } else {
      note.textContent = t('settings.storage.history.count', params);
    }
  }

  #mount() {
    this.append(template.content.cloneNode(true));
    fill(this);
    this.usage = createUsage();
    this.retryHistory = createButton(t('settings.storage.history.retry'));
    this.retryHistory.hidden = true;
    this.historyRow = createRow(
      t('settings.storage.history'),
      t('settings.storage.counting'),
      this.retryHistory,
    );
    this.historyRow.querySelector('.row-note').setAttribute('role', 'status');
    this.keep = createSwitch('keep');
    this.keepRow = createRow(
      t('settings.storage.keep'),
      t('settings.storage.keep.note'),
      this.keep,
    );
    this.buttons = {
      delete: createButton(t('settings.storage.delete.button')),
      reset: createButton(t('settings.storage.reset.button')),
      synced: createButton(t('settings.storage.synced.button')),
      identity: createButton(t('settings.storage.identity.button')),
      wipe: createButton(t('settings.storage.wipe.button')),
    };
    this.rows = {
      delete: createRow(
        t('settings.storage.delete'),
        t('settings.storage.counting'),
        this.buttons.delete,
      ),
      reset: createRow(
        t('settings.storage.reset'),
        t('settings.storage.reset.row.note'),
        this.buttons.reset,
      ),
      synced: createRow(
        t('settings.storage.synced'),
        t('settings.storage.synced.row.note'),
        this.buttons.synced,
      ),
      identity: createRow(
        t('settings.storage.identity'),
        t('settings.storage.identity.row.note'),
        this.buttons.identity,
      ),
      wipe: createRow(
        t('settings.storage.wipe'),
        t('settings.storage.wipe.row.note'),
        this.buttons.wipe,
      ),
    };
    this.rows.synced.hidden = true;
    this.rows.identity.hidden = true;
    this.querySelector('[data-group="usage"]').append(
      this.usage.box,
      this.historyRow,
      this.keepRow,
    );
    this.querySelector('[data-group="danger"]').append(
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
    this.#hooks.history();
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
    available.textContent = t('settings.storage.available', {
      size: sizeText(remaining),
    });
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
    if (this.#measuringFiles) {
      text.textContent = t('settings.storage.measuring');
    } else if (this.#details === null) {
      text.textContent = t('settings.storage.unavailable');
    } else {
      text.textContent = t('settings.storage.local', {
        size: usageSize(total),
      });
    }
    bar.setAttribute('aria-label', text.textContent);
  }

  paintKeep() {
    const storage = globalThis.navigator?.storage;
    const canPersist = typeof storage?.persist === 'function';
    const note = this.keepRow.querySelector('.row-note');
    this.keep.checked = this.isPersisted;
    this.keep.disabled = !canPersist || this.isPersisted;
    if (!canPersist) {
      note.textContent = t('settings.storage.keep.unsupported');
    } else if (this.isPersisted) {
      note.textContent = t('settings.storage.keep.kept');
    } else {
      note.textContent = this.isDeclined
        ? t('settings.storage.keep.declined')
        : t('settings.storage.keep.note');
    }
  }

  paintDanger() {
    const isRecording = this.#hooks.isRecording();
    const note = this.rows.delete.querySelector('.row-note');
    const button = this.buttons.delete;
    const bytes = this.sizes?.recordings ?? 0;
    if (this.isCounting && this.sizes === null) {
      note.textContent = t('settings.storage.counting');
    } else if (this.count === 0) {
      note.textContent = t('settings.storage.recordings.none');
    } else {
      note.textContent = t('settings.storage.recordings.note', {
        count: this.count,
        size: sizeText(bytes),
      });
    }
    const isDeleting = this.#pending === 'delete';
    button.disabled = isDeleting || isRecording || this.count === 0;
    button.title = isRecording ? t('settings.storage.busy') : '';
    this.buttons.reset.disabled = this.#pending === 'reset';
    this.rows.synced.hidden = typeof this.#hooks.synced !== 'function';
    this.buttons.synced.disabled = this.#pending === 'synced';
    this.rows.identity.hidden = typeof this.#hooks.identity !== 'function';
    this.buttons.identity.disabled = this.#pending === 'identity';
    this.buttons.wipe.disabled = this.#pending === 'wipe' || isRecording;
    this.buttons.wipe.title = isRecording ? t('settings.storage.busy') : '';
  }

  paint() {
    if (!this.#hooks || !this.#lifetime) return;
    this.paintUsage();
    this.paintKeep();
    this.paintDanger();
  }
}

globalThis.customElements.define('xxii-settings-storage', StoragePage);
