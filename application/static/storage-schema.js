import { compoundId } from './globalstorage.js';

const HOSTED = ['author', 'chat', 'feed', 'profile-photo'];
const LOCAL = [
  'local-preference',
  'local-private-preference',
  'enrollment-merge',
  'installation',
  'storage-maintenance',
  'account-event',
  'account-state',
  'list-key',
  'scope-state',
  'pairing-journal',
  'file-state',
  'recording-publication',
  'selected-uplink',
  'admission',
  'local-recording',
  'local-recording-poster',
  'local-studio-asset',
  'local-studio-settings',
  'local-file',
  'file-cache',
  'file-use',
  'file-hold',
  'file-unlink',
  'profile',
  'app-settings',
  'call-settings',
  'contact-volume',
  'contacts',
  'device-labels',
  'admin-transfers',
  'leave-requests',
  'subscriptions',
  'saved-messages',
  'followed-threads',
  'blocked-contacts',
  'accepted-groups',
  'direct-pairs',
  'hidden',
  'sidebar-pins',
  'video-playlists',
  'playlist-items',
  'video-history',
  'drafts',
  'shared',
  'recordings',
  'period-check',
  'period-node',
  'period-finding',
];
const CHAT_RECORDS = [
  'chat-state',
  'chat-order',
  'chat-history',
  'chat-change',
  'chat-meta',
  'chat-read',
  'chat-key',
  'chat-commit',
  'chat-member',
  'chat-group',
  'chat-author',
  'chat-head',
  'key-position',
  'chat-outbox',
  'blob-ref',
  'erase-due',
  'personal-record',
  'personal-name',
  'personal-dead',
  'personal-sweep',
  'file-link',
  'chat-listed',
  'account-record',
  'account-founding',
  'account-marker',
  'turn-revocation',
];
const LOGS = ['chat-entry', 'chat-files', 'period-confirmation'];
// Lists whose entries are never erased: each append names its head
const LEDGERS = ['account-entry'];
const PROTECTED = [
  'scope-state',
  'pairing-journal',
  'list-key',
  'chat-outbox',
  'file-hold',
];
const INDEXES = new Map([
  ['blob-ref', [{ fields: ['digest', 'staged'] }, 'operation']],
  ['chat-member', ['role']],
  ['key-position', ['commit']],
  ['personal-record', ['queued']],
  ['file-cache', ['used', 'digest', 'room']],
  ['file-use', ['blob', 'room']],
]);
const ORDERED = new Map([
  ['chat-state', { pin: 'number' }],
  ['chat-change', { change: 'string' }],
  [
    'chat-order',
    {
      oldest: 'string',
      newest: 'string',
      mention: 'number',
      reply: 'number',
      parent: 'string',
    },
  ],
  ['blob-ref', { staged: 'number' }],
  ['erase-due', { due: 'number' }],
  ['key-position', { seq: 'number', choice: '?string' }],
  ['chat-member', { userId: 'string', account: 'string' }],
  ['personal-name', { name: 'string' }],
  ['personal-dead', { seq: 'number' }],
  ['personal-sweep', { due: 'number' }],
  ['file-link', { account: 'string', use: 'string' }],
  ['chat-listed', { chat: 'string' }],
  ['saved-messages', { newest: 'string' }],
  ['followed-threads', { newest: 'string' }],
  ['shared', { newest: 'string' }],
  ['recordings', { newest: 'string' }],
  ['video-history', { newest: 'string' }],
]);

const KEEPS = new Set([
  ...HOSTED,
  'local-preference',
  'local-private-preference',
]);

const keepsExternalId = (entity) => KEEPS.has(entity);

const productEntity = (name, strategy, sync) => {
  const keeps = keepsExternalId(name);
  const fields = keeps ? { externalId: 'string' } : {};
  const indexes = keeps ? ['externalId'] : [];
  if (name === 'profile-photo') indexes.push('checksum');
  const listed = INDEXES.get(name) ?? [];
  indexes.push(...listed);
  for (const [field, type] of Object.entries(ORDERED.get(name) ?? {})) {
    fields[field] = type;
    indexes.push(field);
  }
  let encrypt = '';
  if (name === 'local-private-preference') encrypt = 'xxii-preferences';
  if (name === 'enrollment-merge') encrypt = 'xxii-enrollment';
  if (PROTECTED.includes(name)) encrypt = 'xxii-protected-state';
  return { fields, indexes, strategy, sync, encrypt };
};

const productSchema = {
  entities: Object.fromEntries([
    ...HOSTED.map((name) => [name, productEntity(name, 'mutable', 'snapshot')]),
    ...LOCAL.map((name) => [name, productEntity(name, 'mutable', 'local')]),
    ...CHAT_RECORDS.map((name) => [
      name,
      productEntity(name, 'mutable', 'local'),
    ]),
    ...LOGS.map((name) => [name, productEntity(name, 'log', 'local')]),
    ...LEDGERS.map((name) => [
      name,
      { ...productEntity(name, 'log', 'local'), ledger: true },
    ]),
    [
      'conversation-evidence',
      productEntity('conversation-evidence', 'versioned', 'local'),
    ],
  ]),
};

const productId = (entity, scope, externalId) => {
  const tuple = [entity, scope, externalId];
  if (!tuple.every((value) => typeof value === 'string' && value.length > 0)) {
    throw new TypeError('Invalid product record identity');
  }
  return compoundId(entity, scope, externalId);
};

const productData = (entity, externalId, data) =>
  keepsExternalId(entity) ? { ...data, externalId } : { ...data };

const partsOf = (id) => {
  try {
    const parts = JSON.parse(id);
    return Array.isArray(parts) ? parts : null;
  } catch {
    return null;
  }
};

const externalIdOf = ({ id, entity, scope }) => {
  const parts = partsOf(id);
  if (parts?.length !== 3) return null;
  try {
    return productId(entity, scope, parts[2]) === id ? parts[2] : null;
  } catch {
    return null;
  }
};

const productRecord = (item) => {
  if (!item || typeof item.id !== 'string') return null;
  if (typeof item.data !== 'object' || item.data === null) return null;
  const id = externalIdOf(item);
  if (id === null) return null;
  const { id: recordId, entity, scope, revision } = item;
  if (!keepsExternalId(entity)) {
    return { id, recordId, entity, scope, revision, data: item.data };
  }
  const { externalId, ...data } = item.data;
  if (externalId !== id) return null;
  return { id, recordId, entity, scope, revision, data };
};

const PRODUCT_LOOKUP_LIMIT = 64;

const AMBIGUOUS = 'Ambiguous or incomplete product record lookup';

const isPermitted = async (record, permit) => {
  if (!record) return false;
  if (!permit) return true;
  const allowed = await permit(record);
  return allowed === true;
};

const readProductRecord = async (storage, externalId, options, entities) => {
  const { scope, permit } = options;
  let found = null;
  for (const name of entities) {
    const id = productId(name, scope, externalId);
    const record = productRecord(await storage.readRecord(id));
    const permitted = await isPermitted(record, permit);
    if (!permitted) continue;
    if (found) throw new Error(AMBIGUOUS);
    found = record;
  }
  return found;
};

const queryProductRecord = async (storage, externalId, options, entities) => {
  const { permit } = options;
  if (!entities.every(keepsExternalId)) {
    throw new TypeError('Product lookup requires the entity and scope');
  }
  const limit = permit ? PRODUCT_LOOKUP_LIMIT : 2;
  let found = null;
  for (const name of entities) {
    const where = { externalId };
    const query = { entity: name, where, limit: limit + 1 };
    const { items, truncated } = await storage.query(query);
    if (truncated || items.length > limit) throw new Error(AMBIGUOUS);
    for (const item of items) {
      const record = productRecord(item);
      const permitted = await isPermitted(record, permit);
      if (!permitted) continue;
      if (found) throw new Error(AMBIGUOUS);
      found = record;
    }
  }
  return found;
};

const findProductRecord = (storage, externalId, options = {}) => {
  const { entity, scope } = options;
  const definitions = storage.schema?.entities ?? productSchema.entities;
  const names = Object.keys(definitions);
  if (scope) {
    const entities = entity ? [entity] : Array.from(options.entities ?? names);
    return readProductRecord(storage, externalId, options, entities);
  }
  const known = names.filter(keepsExternalId);
  const entities = entity ? [entity] : Array.from(options.entities ?? known);
  return queryProductRecord(storage, externalId, options, entities);
};

export {
  keepsExternalId,
  productSchema,
  productId,
  productData,
  productRecord,
  findProductRecord,
};
