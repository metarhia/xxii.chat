import { Emitter } from './metautil.js';
import { DEVELOPMENT, describeTransport } from './transport-protection.js';
import { describeConnecting } from './transport-protection.js';
import { worstOf } from './transport-protection.js';

const SEPARATOR = ' · ';
const ALERTS = ['warning', 'blocked'];

const noticeOf = (description) => {
  if (description.level === 'warning') return description.warning;
  const { label, detail } = description;
  return description.blocking ? `${label}. ${detail}` : '';
};

const uniqueOf = (texts) => [...new Set(texts.filter(Boolean))];

const blockingOf = (entries) => {
  for (const { name, description } of entries) {
    if (!description.blocking) continue;
    const { code, label, detail, retry, review } = description;
    return { name, code, label, detail, retry, review };
  }
  return null;
};

const summaryOf = (entries) => {
  const descriptions = entries.map(({ description }) => description);
  const shown = descriptions.filter(({ level }) => level !== 'idle');
  const idle = descriptions.length > 0 && shown.length === 0;
  const labels = uniqueOf(shown.map(({ label }) => label));
  const alerts = shown.filter(({ level }) => ALERTS.includes(level));
  const notices = uniqueOf(alerts.map(noticeOf));
  const label = idle ? descriptions[0].label : labels.join(SEPARATOR);
  const level = worstOf(descriptions)?.level ?? 'idle';
  const notice = notices.join(' ');
  const blocking = blockingOf(entries);
  return { level, label, notice, blocking, descriptions };
};

const signatureOf = ({ description, until, owner }) => {
  const { level, label, detail, warning, code } = description;
  return [level, label, detail, warning, code, until, owner].join('|');
};

const hasUnknownHop = (protection) => {
  const hops = Array.isArray(protection?.hops) ? protection.hops : [];
  return hops.length === 0 || hops.some(({ link }) => link === 'unknown');
};

const hold = (watcher) => {
  watcher.holders++;
  let isHeld = true;
  return () => {
    if (!isHeld) return;
    isHeld = false;
    if (--watcher.holders === 0) watcher.teardown();
  };
};

const isSame = (left, right) =>
  left.level === right.level &&
  left.label === right.label &&
  left.notice === right.notice &&
  left.blocking?.name === right.blocking?.name &&
  left.blocking?.code === right.blocking?.code;

class ProtectionBoard extends Emitter {
  #entries = new Map();
  #watched = new Map();
  #serial = 0;
  #development = DEVELOPMENT;
  #pins = new Map();
  #summary = summaryOf([]);

  get summary() {
    return this.#summary;
  }

  describe(name) {
    for (const entry of this.#entries.values()) {
      if (entry.name === name) return entry.description;
    }
    return null;
  }

  configure(development) {
    this.#development = development ?? DEVELOPMENT;
    for (const entry of this.#entries.values()) this.#describe(entry);
    this.#publish();
  }

  pin(name, fingerprint) {
    const isText = typeof fingerprint === 'string' && fingerprint !== '';
    if (isText) this.#pins.set(name, fingerprint);
    else this.#pins.delete(name);
    for (const [id, entry] of this.#entries) {
      if (entry.name !== name) continue;
      const before = signatureOf(entry);
      this.#describe(entry);
      if (signatureOf(entry) !== before) this.emit('update', name);
      this.#entries.set(id, entry);
    }
    this.#publish();
  }

  set(key, facts) {
    this.#put(key, key, facts);
  }

  track(name, facts) {
    const id = `${name}#${this.#serial++}`;
    this.#put(id, name, facts);
    const update = (next) => {
      if (this.#entries.has(id)) this.#put(id, name, next);
    };
    return { update, release: () => this.remove(id) };
  }

  state(name) {
    const entry = this.#find((item) => item.name === name);
    if (!entry) return null;
    const { description, until, retry } = entry;
    return { description, until, canRetry: typeof retry === 'function' };
  }

  retry(name) {
    const entry = this.#find((item) => item.name === name);
    if (typeof entry?.retry !== 'function') return false;
    entry.retry();
    return true;
  }

  describeOwner(owner) {
    if (!owner) return null;
    const isLive = (entry) =>
      entry.owner === owner && entry.description.level !== 'idle';
    return this.#find(isLive)?.description ?? null;
  }

  annotate(text, owner) {
    const description = this.describeOwner(owner);
    return description ? `${text}${SEPARATOR}${description.label}` : text;
  }

  #find(match) {
    for (const entry of this.#entries.values()) {
      if (match(entry)) return entry;
    }
    return null;
  }

  #put(id, name, facts) {
    const { protection, connected = true, kind = 'ordinary' } = facts;
    const { owner = '', until = 0, retry = null } = facts;
    const { connecting = false } = facts;
    const known = this.#entries.get(id);
    const before = known ? signatureOf(known) : '';
    const entry = known ?? { name, description: null };
    Object.assign(entry, { protection, connected, kind });
    Object.assign(entry, { owner, until, retry, connecting });
    this.#describe(entry);
    this.#entries.set(id, entry);
    if (signatureOf(entry) !== before) this.emit('update', name);
    this.#publish();
  }

  remove(key) {
    const entry = this.#entries.get(key);
    if (!entry || !this.#entries.delete(key)) return;
    this.emit('update', entry.name);
    this.#publish();
  }

  watch(key, connection, options = {}) {
    const existing = this.#watched.get(connection);
    if (existing) return hold(existing);
    const { kind = 'ordinary', proxied = false, retry = null } = options;
    const id = `${key}#${this.#serial++}`;
    const isOpen = connection.active === true;
    const isKnown = !hasUnknownHop(connection.protection);
    const state = { connected: isOpen && (!proxied || isKnown) };
    const apply = (protection = connection.protection) => {
      const { connected } = state;
      this.#put(id, key, { protection, connected, kind, retry });
    };
    const onProtection = (protection) => apply(protection);
    const onStatus = (status) => {
      state.connected = status?.connected === true;
      apply(status?.protection ?? connection.protection);
    };
    const onOpen = () => {
      state.connected = true;
      apply();
    };
    const onClose = () => {
      state.connected = false;
      apply();
    };
    connection.on('protection', onProtection);
    connection.on('status', onStatus);
    if (!proxied) connection.on('open', onOpen);
    connection.on('close', onClose);
    apply();
    const teardown = () => {
      this.#watched.delete(connection);
      connection.off('protection', onProtection);
      connection.off('status', onStatus);
      connection.off('open', onOpen);
      connection.off('close', onClose);
      this.remove(id);
    };
    const watcher = { teardown, holders: 0 };
    this.#watched.set(connection, watcher);
    return hold(watcher);
  }

  #describe(entry) {
    const { protection, connected, kind, retry } = entry;
    if (entry.connecting) {
      entry.description = describeConnecting(kind);
      return;
    }
    const development = this.#development;
    const canRetry = typeof retry === 'function';
    const pinned = this.#pins.get(entry.name) ?? '';
    const options = { kind, connected, development, canRetry, pinned };
    entry.description = describeTransport(protection, options);
  }

  #publish() {
    const entries = [...this.#entries.values()];
    const own = entries.filter(({ kind }) => kind !== 'mesh');
    const summary = summaryOf(own);
    const previous = this.#summary;
    this.#summary = summary;
    if (!isSame(summary, previous)) this.emit('change', summary);
  }
}

const createProtectionBoard = () => new ProtectionBoard();

const protectionBoard = createProtectionBoard();

export { ProtectionBoard, createProtectionBoard, protectionBoard };
