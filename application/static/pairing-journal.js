import { productId, productData, productRecord } from './storage-schema.js';
import { utf8, canonicalText } from './canonical.js';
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

const createPairingJournal = (storage) => {
  const entity = 'pairing-journal';
  const scope = 'local:pairing';
  const keyOf = (kind, id) => {
    if (!KINDS.includes(kind) || !isRandomId(id)) {
      throw new Error('journal/identity');
    }
    return nameOf(kind, id);
  };
  return {
    async get(kind, id) {
      const key = keyOf(kind, id);
      const row = productRecord(
        await storage.readRecord(await productId(entity, scope, key)),
      );
      if (!row) return null;
      if (
        row.id !== key ||
        row.entity !== entity ||
        row.scope !== scope ||
        !isRecord(row.data, kind, id)
      ) {
        throw new Error('journal/corrupt');
      }
      return row.data;
    },
    async put(record) {
      const { t: kind, id } = record;
      const key = keyOf(kind, id);
      const full = { ...record, v: VERSION };
      if (!isRecord(full, kind, id)) throw new Error('journal/record');
      if (utf8(canonicalText(full)).length > RECORD_MAX_BYTES) {
        throw new Error('journal/size');
      }
      await storage.set(
        await productId(entity, scope, key),
        productData(key, full),
        { entity, scope },
      );
    },
    async drop(kind, id) {
      await storage.delete(await productId(entity, scope, keyOf(kind, id)));
    },
    async entries() {
      const entries = [];
      const limit = 128;
      for (let offset = 0; ; offset += limit) {
        const page = await storage.query({
          entity,
          scope,
          offset,
          limit,
          fields: ['externalId'],
        });
        if (page.truncated) throw new Error('journal/incomplete');
        for (const { data } of page.items) {
          const entry = parseName(data.externalId);
          if (!entry) throw new Error('journal/corrupt');
          entries.push(entry);
        }
        if (page.items.length < limit) return entries;
      }
    },
  };
};

const isStale = (record, now) => {
  const { t: kind, state } = record;
  const isAdmin = kind === 'admin' && state === 'committed';
  const isOpen = kind === 'join' && state === 'pending';
  const expiry = record.exp ?? record.at;
  const base = isAdmin || isOpen ? expiry : record.at;
  const isDone = kind === 'join' && state === 'done';
  return (isAdmin || isOpen || isDone) && now > base + RETAIN_MS;
};

export { VERSION, RETAIN_MS, createPairingJournal, isStale };
