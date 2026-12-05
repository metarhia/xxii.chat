import { isRandomId } from './ids.js';

const FILE_TYPE = 'file';
const ENTITY = 'file';
const MAX_REV = 0xffffffff;
const NAMES = ['fileId', 'manifest', 'rev'];
const BLOB = /^[0-9a-f]{64}$/;

const isBlobId = (value) => typeof value === 'string' && BLOB.test(value);

const fileMutation = ({ fileId, rev, manifest }) => ({
  entity: ENTITY,
  target: `${ENTITY}:${manifest}`,
  fields: { fileId, rev, manifest },
});

const refOf = (value) => {
  if (typeof value !== 'object' || value === null) return null;
  const { fileId, rev, manifest } = value;
  const isRev = Number.isSafeInteger(rev) && rev >= 0 && rev <= MAX_REV;
  const isRef = isRandomId(fileId) && isBlobId(manifest) && isRev;
  return isRef ? { fileId, rev, manifest } : null;
};

const checkFileDelta = ({ delta }) => {
  if (delta.entity !== ENTITY) return 'entity';
  const { target, data } = delta;
  if (Object.keys(data).sort().join() !== NAMES.join()) return 'field';
  const value = {};
  for (const name of NAMES) {
    const register = data[name]?.$lww;
    if (register === undefined) return 'field';
    value[name] = register.value;
  }
  const ref = refOf(value);
  if (ref === null) return 'ref';
  return target === `${ENTITY}:${ref.manifest}` || 'target';
};

export { FILE_TYPE, ENTITY, isBlobId, fileMutation, refOf, checkFileDelta };
