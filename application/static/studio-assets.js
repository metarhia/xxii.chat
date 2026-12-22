import { isHex64 } from './ids.js';
import { textError } from './coded-error.js';

const STUDIO_ASSET_PATH = '/studio/assets/';
const ASSET_PREFIX = 'studio-asset-';
const UPLOAD_BLOCK = 4 * 1024 * 1024;
const MB = 1000 * 1000;
const LIMITS = { image: 10, audio: 50, video: 200 };
const MEDIA_TYPE = /^[\x20-\x7e]{1,255}$/;

const groupOf = (type) => {
  const slash = typeof type === 'string' ? type.indexOf('/') : -1;
  const group = slash > 0 ? type.slice(0, slash) : '';
  return Object.hasOwn(LIMITS, group) ? group : '';
};

const assetFields = ({ name, type, size } = {}) => {
  const group = groupOf(type);
  if (
    !group ||
    !MEDIA_TYPE.test(type) ||
    !Number.isSafeInteger(size) ||
    size < 1
  ) {
    throw textError('error.studio.assetType');
  }
  const limit = LIMITS[group];
  if (size > limit * MB) throw textError('error.studio.assetSize', { limit });
  if (typeof name !== 'string' || !name || name.length > 4096) {
    throw textError('error.studio.assetName');
  }
  return { name, type, size };
};

const isAssetId = (id) =>
  typeof id === 'string' &&
  id.startsWith(ASSET_PREFIX) &&
  isHex64(id.slice(ASSET_PREFIX.length));

const studioAssetUrl = (id) => STUDIO_ASSET_PATH + id;

export { ASSET_PREFIX, STUDIO_ASSET_PATH, UPLOAD_BLOCK };
export { groupOf, assetFields, isAssetId };
export { studioAssetUrl };
