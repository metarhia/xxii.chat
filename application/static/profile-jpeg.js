const PHOTO_SIDE = 128;
const MAX_PHOTO_SIZE = 64 * 1024;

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

export { isProfileJpeg };
