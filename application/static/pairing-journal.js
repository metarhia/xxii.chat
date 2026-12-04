import { utf8, canonicalText, parseCanonical } from './canonical.js';
import { isRandomId } from './ids.js';

const VERSION = 1;
const RECORD_MAX_BYTES = 262144;
const RETAIN_MS = 24 * 60 * 60 * 1000;
const KINDS = ['admin', 'join'];
const STATES = new Map([
  ['admin', ['prepared', 'committed']],
  ['join', ['pending', 'received', 'done']],
]);

const nameOf = (kind, id) => `${kind}.${id}`;

const parseName = (name) => {
  const dot = name.indexOf('.');
  const kind = name.slice(0, dot);
  const id = name.slice(dot + 1);
  const isKnown = KINDS.includes(kind) && isRandomId(id);
  return isKnown ? { kind, id } : null;
};

const isRecord = (record, kind, id) =>
  record?.v === VERSION &&
  record.t === kind &&
  record.id === id &&
  STATES.get(kind).includes(record.state) &&
  Number.isSafeInteger(record.at);

const createJournal = (store) => ({
  async get(kind, id) {
    const bytes = await store.read(nameOf(kind, id));
    if (bytes === null) return null;
    try {
      const record = parseCanonical(bytes, RECORD_MAX_BYTES);
      return isRecord(record, kind, id) ? record : null;
    } catch {
      return null;
    }
  },

  async put(record) {
    const { t: kind, id } = record;
    const full = { ...record, v: VERSION };
    if (!isRecord(full, kind, id)) throw new Error('journal/record');
    const bytes = utf8(canonicalText(full));
    if (bytes.length > RECORD_MAX_BYTES) throw new Error('journal/size');
    await store.write(nameOf(kind, id), bytes);
    const stored = await store.read(nameOf(kind, id));
    const isSame =
      stored !== null &&
      stored.length === bytes.length &&
      stored.every((byte, i) => byte === bytes[i]);
    if (!isSame) throw new Error('journal/write');
  },

  drop: (kind, id) => store.remove(nameOf(kind, id)),

  async entries() {
    const names = await store.list('');
    return names.map(parseName).filter((entry) => entry !== null);
  },
});

const isStale = (record, now) => {
  const { t: kind, state } = record;
  const isAdmin = kind === 'admin' && state === 'committed';
  const isOpen = kind === 'join' && state === 'pending';
  const expiry = record.exp ?? record.at;
  const base = isAdmin || isOpen ? expiry : record.at;
  const isDone = kind === 'join' && state === 'done';
  return (isAdmin || isOpen || isDone) && now > base + RETAIN_MS;
};

export { VERSION, RETAIN_MS, createJournal, isStale };
