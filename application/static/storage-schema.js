import { compoundId } from './globalstorage.js';

const HOSTED = [
  'author',
  'chat',
  'feed',
  'message',
  'post',
  'call',
  'recording',
  'file',
  'vote',
  'reaction',
  'profile-photo',
  'folder',
  'entry',
  'contactRequest',
];
const LOCAL = [
  'local-preference',
  'local-private-preference',
  'enrollment-merge',
  'installation',
  'storage-maintenance',
  'membership',
  'scope-key',
  'scope-state',
  'pairing-journal',
  'file-state',
  'recording-publication',
  'recording-publisher',
  'selected-uplink',
  'hosted-selection',
  'hosted-access',
  'hosting',
  'opaque-scope',
  'local-recording',
  'local-recording-poster',
  'local-studio-asset',
  'local-studio-settings',
  'local-file',
  'local-video',
  'local-video-poster',
  'protected-binary',
  'protected-manifest',
  'attachment',
  'profile',
  'app-settings',
  'call-settings',
  'contact-volume',
  'contacts',
  'device-labels',
  'admin-transfers',
  'checkpoint-sets',
  'leave-requests',
  'subscriptions',
  'saved-messages',
  'followed-threads',
  'blocked-contacts',
  'hidden',
  'sidebar-pins',
  'video-playlists',
  'playlist-items',
  'receipt',
  'video-history',
  'read-marks',
  'drafts',
];
const IMMUTABLE = ['attachment-bytes', 'opaque-blob', 'opaque-envelope'];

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
  if (name === 'message' || name === 'post') {
    fields.content = { type: 'string', text: true };
  }
  if (name === 'file' || name === 'profile-photo') indexes.push('checksum');
  if (name === 'hosted-access') indexes.push('allowed');
  if (name === 'recording-publication') indexes.push('fileId');
  if (name === 'opaque-blob') {
    indexes.push({ fields: ['binary.namespace', 'binary.digest'] });
  }
  let encrypt = '';
  if (name === 'local-private-preference') encrypt = 'xxii-preferences';
  if (name === 'enrollment-merge') encrypt = 'xxii-enrollment';
  if (['scope-key', 'scope-state', 'pairing-journal'].includes(name)) {
    encrypt = 'xxii-protected-state';
  }
  return { fields, indexes, strategy, sync, encrypt };
};

const productSchema = {
  entities: Object.fromEntries([
    ...HOSTED.map((name) => [name, productEntity(name, 'mutable', 'snapshot')]),
    ...LOCAL.map((name) => [name, productEntity(name, 'mutable', 'local')]),
    ...IMMUTABLE.map((name) => [
      name,
      productEntity(name, 'immutable', 'snapshot'),
    ]),
    ['opaque-operation', productEntity('opaque-operation', 'mutable', 'local')],
    [
      'membership-event',
      productEntity('membership-event', 'immutable', 'local'),
    ],
    [
      'membership-genesis',
      productEntity('membership-genesis', 'immutable', 'local'),
    ],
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
