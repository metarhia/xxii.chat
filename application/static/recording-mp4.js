const BOX_HEADER = 8;
const WIDE_SIZE = 8;
const AAC_RATES = Object.freeze([
  96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025,
  8000, 7350,
]);

const fourcc = (bytes) =>
  String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);

const viewOf = (bytes) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

const boxAt = (read, at, limit) => {
  if (limit - at < BOX_HEADER) return null;
  const head = read(at, BOX_HEADER);
  if (head.length !== BOX_HEADER) return null;
  const type = fourcc(head.subarray(4));
  let size = viewOf(head).getUint32(0);
  let header = BOX_HEADER;
  if (size === 1) {
    if (limit - at < BOX_HEADER + WIDE_SIZE) return null;
    const extra = read(at + BOX_HEADER, WIDE_SIZE);
    if (extra.length !== WIDE_SIZE) return null;
    size = Number(viewOf(extra).getBigUint64(0));
    header += WIDE_SIZE;
  } else if (size === 0) {
    size = limit - at;
  }
  const start = at + header;
  const stop = at + size;
  if (!Number.isSafeInteger(stop) || stop < start) return null;
  return { type, start, end: Math.min(stop, limit) };
};

const boxesOf = function* (read, start, end) {
  let at = start;
  while (at < end) {
    const box = boxAt(read, at, end);
    if (!box) break;
    yield box;
    at = box.end;
  }
};

const fieldAt = (read, box, offset, length) => {
  const at = box.start + offset;
  if (at + length > box.end) return null;
  const bytes = read(at, length);
  return bytes.length === length ? bytes : null;
};

const uintAt = (read, box, offset) => {
  const bytes = fieldAt(read, box, offset, 4);
  return bytes ? viewOf(bytes).getUint32(0) : null;
};

const versionOf = (read, box) => fieldAt(read, box, 0, 1)?.[0];

const afterDates = (read, box) => {
  const version = versionOf(read, box);
  if (version === 0) return uintAt(read, box, 12);
  if (version === 1) return uintAt(read, box, 20);
  return null;
};

export { AAC_RATES, boxAt, boxesOf, viewOf, fieldAt, afterDates };
