import { sha256Hex } from './hash.js';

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

const productEntity = (name, strategy, sync) => {
  const fields = { externalId: 'string' };
  const indexes = [{ fields: ['externalId'], unique: true }];
  if (name === 'message' || name === 'post') {
    fields.content = { type: 'string', text: true };
  }
  if (name === 'file' || name === 'profile-photo') indexes.push('checksum');
  if (name === 'hosted-access') {
    indexes.push({ fields: ['allowed', 'externalId'] });
  }
  if (name === 'recording-publication') indexes.push('fileId');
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
    ...HOSTED.map((name) => [name, productEntity(name, 'mutable', 'sync')]),
    ...LOCAL.map((name) => [name, productEntity(name, 'mutable', 'local')]),
    ...IMMUTABLE.map((name) => [
      name,
      productEntity(name, 'immutable', 'sync'),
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

const productEncoder = new TextEncoder();

const productId = async (entity, scope, externalId) => {
  const tuple = [entity, scope, externalId];
  if (!tuple.every((value) => typeof value === 'string' && value.length > 0)) {
    throw new TypeError('Invalid product record identity');
  }
  const value = productEncoder.encode(
    `xxii:storage:1\n${JSON.stringify(tuple)}`,
  );
  const hex = await sha256Hex(value);
  const variant = ((parseInt(hex[16], 16) & 3) | 8).toString(16);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `8${hex.slice(13, 16)}`,
    variant + hex.slice(17, 20),
    hex.slice(20, 32),
  ].join('-');
};

const productData = (externalId, data) => ({ ...data, externalId });

const productRecord = (item) => {
  if (!item || typeof item.data?.externalId !== 'string') return null;
  const { id: recordId, entity, scope, revision } = item;
  const { externalId: id, ...data } = item.data;
  return { id, recordId, entity, scope, revision, data };
};

const PRODUCT_LOOKUP_LIMIT = 64;

const findProductRecord = async (storage, externalId, options = {}) => {
  const { entity, scope, permit } = options;
  if (entity && scope) {
    const id = await productId(entity, scope, externalId);
    const record = productRecord(await storage.readRecord(id));
    if (
      record?.id !== externalId ||
      record.entity !== entity ||
      record.scope !== scope
    ) {
      return null;
    }
    if (permit) {
      const allowed = await permit(record);
      if (!allowed) return null;
    }
    return record;
  }
  const definitions = storage.schema?.entities ?? productSchema.entities;
  const names = options.entities ?? Object.keys(definitions);
  const entities = entity ? [entity] : names;
  const limit = permit ? PRODUCT_LOOKUP_LIMIT : 2;
  let found = null;
  for (const name of entities) {
    const query = { entity: name, scope, where: { externalId }, limit };
    const { items, total, truncated } = await storage.query(query);
    if (truncated || (items.length === limit && total !== items.length)) {
      throw new Error('Ambiguous or incomplete product record lookup');
    }
    for (const item of items) {
      const record = productRecord(item);
      if (!record) continue;
      const permitted = permit ? await permit(record) : true;
      if (!permitted) continue;
      if (found) {
        throw new Error('Ambiguous or incomplete product record lookup');
      }
      found = record;
    }
  }
  return found;
};

export {
  productSchema,
  productId,
  productData,
  productRecord,
  findProductRecord,
};
