const IMMUTABLE = {
  message: ['author', 'chat'],
  post: ['author', 'feed'],
  chat: ['owner'],
  feed: ['owner'],
  folder: ['owner'],
  file: ['author', 'chat', 'message', 'checksum', 'fileId'],
  attachment: ['author', 'chat', 'message', 'fileId'],
  'profile-photo': ['author', 'chat'],
  vote: ['author', 'chat', 'message', 'label', 'occurrence'],
  reaction: ['author', 'chat', 'message', 'reaction'],
  recording: ['author', 'chat'],
  call: ['host', 'chat'],
  contactRequest: ['author', 'chat'],
};

const USER_FIELDS = ['author', 'owner', 'host'];

const immutableNames = (entity) =>
  Object.hasOwn(IMMUTABLE, entity) ? IMMUTABLE[entity] : [];

const userFieldOf = (entity) =>
  immutableNames(entity).find((name) => USER_FIELDS.includes(name)) ?? '';

const fieldsOf = (entity, record) => {
  const fields = {};
  for (const name of immutableNames(entity)) {
    if (record?.[name] !== undefined) fields[name] = record[name];
  }
  return fields;
};

const valueOf = (node) => node?.$lww?.value;

const violation = ({ record, delta }) => {
  const { entity, data } = delta;
  for (const name of immutableNames(entity)) {
    const node = data[name];
    if (node === undefined) continue;
    const known = record?.[name];
    if (known !== undefined && known !== valueOf(node)) return 'immutable';
  }
  const proof = valueOf(data.proof);
  if (proof === undefined) return '';
  if (record?.proof !== undefined && record.proof !== proof) return 'proof';
  return '';
};

const SHARED = { message: ['pinned', 'op'], post: ['pinned'] };

const directViolation = ({ record, delta, userId }) => {
  const { entity, data } = delta;
  const field = userFieldOf(entity);
  if (field === '') return '';
  const claimed = valueOf(data[field]);
  if (claimed !== undefined && claimed !== userId) return 'author';
  const owner = record?.[field];
  if (owner === undefined && claimed !== userId) return 'author';
  if (owner !== undefined && owner !== userId) {
    const allowed = SHARED[entity] ?? [];
    const names = Object.keys(data);
    const isShared =
      names.length > 0 && names.every((n) => allowed.includes(n));
    if (!isShared) return 'foreign';
  }
  return violation({ record, delta });
};

const mayModify = ({ record, entity, user }) => {
  const field = userFieldOf(entity);
  const author = record?.[field];
  if (field === '' || typeof author !== 'string') return false;
  return author === user;
};

const guardOf = (check, replicaOf) => (delta) => {
  if (!check(delta)) return false;
  const replica = replicaOf();
  const record = replica?.get(delta.target);
  return violation({ record, delta }) === '';
};

export {
  IMMUTABLE,
  immutableNames,
  userFieldOf,
  fieldsOf,
  violation,
  directViolation,
  mayModify,
  guardOf,
};
