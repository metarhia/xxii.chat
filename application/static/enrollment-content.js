import { fail } from './canonical.js';
import { isUserId } from './ids.js';
import { targetOf } from './personal-merge.js';
import { checkValue } from './personal-registry.js';
import { findProductRecord } from './storage-schema.js';
import { protectedPage } from './protected-records.js';

const CONTACTS = 'contacts';
const DRAFTS = 'drafts';
const SAVED = 'saved-messages';
const FOLLOWED = 'followed-threads';
const ENTITIES = [CONTACTS, DRAFTS, SAVED, FOLLOWED];
const MAX_ITEMS = 4096;
const MAX_STAGE = 512 * 1024;
const HOSTED = /^[a-z0-9-]{1,64}$/;
const NOTE = /^note-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const MESSAGE = /^[a-zA-Z0-9-]{1,128}$/;
const PAGE = 32;
const encoder = new TextEncoder();

const rank = (entity) => ENTITIES.indexOf(entity);

const isEmpty = (list) => list === undefined || list.length === 0;

const isPlainDraft = ({ text, mentions, files }) =>
  typeof text === 'string' &&
  text.length > 0 &&
  isEmpty(mentions) &&
  isEmpty(files);

const followOf = (key) => {
  const [channel, id, extra] = key.split('/');
  return extra === undefined && HOSTED.test(channel) && MESSAGE.test(id ?? '')
    ? { channel, id }
    : null;
};

const validItem = (item, source) => {
  const { entity, key, fields } = item ?? {};
  if (
    !ENTITIES.includes(entity) ||
    typeof key !== 'string' ||
    !fields ||
    fields.key !== key ||
    Object.keys(item).length !== 3 ||
    !Object.entries(fields).every(([field, value]) =>
      checkValue(entity, field, value),
    )
  ) {
    return false;
  }
  const size = Object.keys(fields).length;
  if (entity === CONTACTS) {
    return (
      size === 4 &&
      fields.on === true &&
      isUserId(key) &&
      key !== source.from &&
      fields.at === 0 &&
      typeof fields.name === 'string'
    );
  }
  if (entity === DRAFTS) {
    return (
      size === 5 &&
      HOSTED.test(key) &&
      isPlainDraft(fields) &&
      fields.seen === 0
    );
  }
  if (entity === SAVED) {
    return (
      size === 4 &&
      fields.on === true &&
      NOTE.test(key) &&
      typeof fields.text === 'string' &&
      fields.text.length > 0 &&
      Number.isSafeInteger(fields.at)
    );
  }
  return (
    size === 3 &&
    fields.on === true &&
    followOf(key) !== null &&
    Number.isSafeInteger(fields.at)
  );
};

const validItems = (items, source) => {
  if (!Array.isArray(items) || items.length > MAX_ITEMS) return false;
  const keys = new Set();
  for (const item of items) {
    if (!validItem(item, source)) return false;
    const key = targetOf(item.entity, item.key);
    if (keys.has(key)) return false;
    keys.add(key);
  }
  return true;
};

const publicScope = async (storage, id) => {
  const row = await findProductRecord(storage, id, {
    entities: ['chat', 'feed'],
    permit: ({ scope }) => scope.startsWith('hosted:'),
  });
  const { scope, entity, data } = row ?? {};
  if (
    !row ||
    row.deleted ||
    !['chat', 'feed'].includes(entity) ||
    scope !== `hosted:${entity}:${id}` ||
    (data?.visibility ?? 'public') !== 'public' ||
    (data?.joinPolicy ?? 'open') !== 'open' ||
    typeof data?.name !== 'string' ||
    !data.name
  ) {
    return null;
  }
  return { scope, entity };
};

const publicItem = async (storage, { entity, key }) => {
  if (entity !== DRAFTS && entity !== FOLLOWED) return true;
  const channel = entity === DRAFTS ? key : followOf(key).channel;
  const scope = await publicScope(storage, channel);
  return scope !== null;
};

const addressItems = (addresses, source) => {
  if (addresses === undefined) return [];
  if (
    addresses?.owner !== source.from ||
    !Array.isArray(addresses.items) ||
    addresses.items.length > MAX_ITEMS
  ) {
    fail('pairing/merge-changed');
  }
  return addresses.items.map(({ peer, name }) => ({
    entity: CONTACTS,
    key: peer,
    fields: { key: peer, name, at: 0, on: true },
  }));
};

const itemOf = (entity, value) => {
  const { key, on, at, text } = value ?? {};
  if (typeof key !== 'string') return null;
  if (entity === DRAFTS) {
    if (!isPlainDraft(value)) return null;
    const fields = { key, text, mentions: [], files: [], seen: 0 };
    return { entity, key, fields };
  }
  if (on !== true) return null;
  const fields = { key, on, at };
  if (entity === CONTACTS) {
    fields.at = 0;
    fields.name = value.name;
  }
  if (entity === SAVED) {
    if (['chat', 'id', 'nick'].some((field) => Object.hasOwn(value, field))) {
      return null;
    }
    fields.text = text;
  }
  return { entity, key, fields };
};

const inspectItems = async ({ storage, namespace, source, addresses }) => {
  const items = addressItems(addresses, source);
  if (!validItems(items, source)) fail('pairing/merge-stage');
  let bytes = encoder.encode(JSON.stringify(items)).length;
  if (bytes > MAX_STAGE) fail('pairing/merge-size');
  const targets = new Set(
    items.map(({ entity, key }) => targetOf(entity, key)),
  );
  for (const entity of ENTITIES) {
    let after;
    do {
      const page = await protectedPage(storage, namespace, entity, after, PAGE);
      for (const { id, value } of page.items) {
        const item = itemOf(entity, value);
        if (
          !item ||
          id !== targetOf(entity, item.key) ||
          targets.has(id) ||
          !validItem(item, source)
        ) {
          continue;
        }
        const allowed = await publicItem(storage, item);
        if (!allowed) continue;
        bytes += encoder.encode(JSON.stringify(item)).length + 1;
        if (bytes > MAX_STAGE || items.length >= MAX_ITEMS) {
          fail('pairing/merge-size');
        }
        items.push(item);
        targets.add(id);
      }
      after = page.next ?? undefined;
    } while (after !== undefined);
  }
  return items.sort((left, right) => {
    const order = rank(left.entity) - rank(right.entity);
    if (order || left.key === right.key) return order;
    return left.key < right.key ? -1 : 1;
  });
};

export { CONTACTS, DRAFTS, SAVED, FOLLOWED, MAX_ITEMS, MAX_STAGE };
export { inspectItems, publicItem, validItems };
