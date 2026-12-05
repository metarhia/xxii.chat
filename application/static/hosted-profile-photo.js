import { sha256Hex } from './hash.js';
import { isHex64, isUserId } from './ids.js';

const PROFILE_PHOTO = 'profile-photo';
const PHOTO_SIDE = 128;
const MAX_PHOTO_SIZE = 64 * 1024;
const PHOTO_SCOPE = /^hosted:(chat|feed):([a-z0-9-]{1,64})$/;
const PHOTO_ID = /^photo-[a-f0-9]{64}$/;
const encoder = new TextEncoder();

const profilePhotoId = async (scope, author) => {
  const input = JSON.stringify([scope, author]);
  return `photo-${await sha256Hex(encoder.encode(input))}`;
};

const isHostedPhoto = (record, data = record?.data) => {
  if (record?.entity !== PROFILE_PHOTO || !PHOTO_ID.test(record.id)) {
    return false;
  }
  const target =
    typeof record.scope === 'string' && PHOTO_SCOPE.exec(record.scope);
  if (
    !target ||
    data?.chat !== target[2] ||
    !isUserId(data.author) ||
    !Number.isSafeInteger(data.timestamp) ||
    data.timestamp < 0 ||
    data.width !== PHOTO_SIDE ||
    data.height !== PHOTO_SIDE
  ) {
    return false;
  }
  const { active, checksum, size } = data;
  if (active === false) return checksum === '' && size === 0;
  return (
    active === true &&
    isHex64(checksum) &&
    Number.isSafeInteger(size) &&
    size > 0 &&
    size <= MAX_PHOTO_SIZE
  );
};

const isProfilePhotoReference = async (record, data = record?.data) => {
  if (!isHostedPhoto(record, data)) return false;
  const expected = await profilePhotoId(record.scope, data.author);
  return record.id === expected;
};

const isProfileJpeg = (bytes) => {
  const size = bytes.byteLength;
  if (
    size < 13 ||
    size > MAX_PHOTO_SIZE ||
    bytes[0] !== 0xff ||
    bytes[1] !== 0xd8 ||
    bytes[size - 2] !== 0xff ||
    bytes[size - 1] !== 0xd9
  ) {
    return false;
  }
  let offset = 2;
  while (offset + 4 < size) {
    if (bytes[offset++] !== 0xff) return false;
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    const length = (bytes[offset] << 8) | bytes[offset + 1];
    if (length < 2 || offset + length >= size) return false;
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      const height = (bytes[offset + 3] << 8) | bytes[offset + 4];
      const width = (bytes[offset + 5] << 8) | bytes[offset + 6];
      return (
        length >= 8 &&
        bytes[offset + 2] === 8 &&
        width === PHOTO_SIDE &&
        height === PHOTO_SIDE
      );
    }
    if (marker === 0xda) return false;
    offset += length;
  }
  return false;
};

export { PROFILE_PHOTO, PHOTO_SIDE, MAX_PHOTO_SIZE };
export {
  profilePhotoId,
  isHostedPhoto,
  isProfilePhotoReference,
  isProfileJpeg,
};
