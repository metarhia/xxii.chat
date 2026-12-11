const PURPOSES = new Set([
  'user-id',
  'device-id',
  'genesis',
  'device',
  'event',
  'event-id',
  'accept-admin',
  'admit-pop',
  'operation',
  'op-key',
  'envelope',
  'envelope-info',
  'conversation',
  'authorship',
  'auth',
  'auth-id',
  'invite',
  'pair-transcript',
  'pair-confirm',
  'pair-sas',
  'pair-sig',
  'pair-commit',
  'pair-enc-pop',
  'checkpoint',
  'keyset',
  'recover-pop',
  'recovery-key',
  'recovery-package',
  'recovery-archive',
  'archive',
  'snapshot-ops',
  'snapshot-state',
  'file-manifest',
  'file-manifest-key',
  'file-chunk',
  'file-chunk-key',
  'file-blob',
  'file-plain',
  'file-root',
  'leave-request',
]);

const KEY = /^[a-z][A-Za-z0-9]{0,31}$/;
const B64U = /^[A-Za-z0-9_-]*$/;
const HEX = /^(?:[0-9a-f]{2})*$/;
const BIDI = new Set([
  0x061c, 0x200e, 0x200f, 0x2028, 0x2029, 0x202a, 0x202b, 0x202c, 0x202d,
  0x202e, 0x2066, 0x2067, 0x2068, 0x2069,
]);

const MAX_DEPTH = 6;
const DEFAULT_MAX_BYTES = 128 * 1024;
const CHUNK = 8192;

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

const coded = (code) => {
  const error = new Error(code);
  error.code = code;
  return error;
};

const fail = (code) => {
  throw coded(code);
};

const utf8 = (text) => encoder.encode(text);

const concat = (...parts) => {
  let size = 0;
  for (const part of parts) size += part.length;
  const result = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
};

const b64u = (bytes) => {
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const chunk = bytes.subarray(i, i + CHUNK);
    binary += String.fromCharCode.apply(null, chunk);
  }
  const plain = btoa(binary);
  return plain.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const unb64u = (text, length = -1) => {
  if (typeof text !== 'string') fail('base64url/type');
  if (!B64U.test(text) || text.length % 4 === 1) fail('base64url/invalid');
  const padded = text.padEnd(Math.ceil(text.length / 4) * 4, '=');
  const plain = padded.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(plain);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  if (b64u(bytes) !== text) fail('base64url/non-canonical');
  if (length >= 0 && bytes.length !== length) fail('base64url/length');
  return bytes;
};

const hex = (bytes) => {
  let text = '';
  for (let i = 0; i < bytes.length; i++) {
    text += bytes[i].toString(16).padStart(2, '0');
  }
  return text;
};

const unhex = (text, length = -1) => {
  if (typeof text !== 'string') fail('hex/type');
  if (!HEX.test(text)) fail('hex/invalid');
  const bytes = new Uint8Array(text.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(text.slice(i * 2, i * 2 + 2), 16);
  }
  if (length >= 0 && bytes.length !== length) fail('hex/length');
  return bytes;
};

const isB64u = (text, length) => {
  try {
    unb64u(text, length);
    return true;
  } catch {
    return false;
  }
};

const isHex = (text, length) => {
  try {
    unhex(text, length);
    return true;
  } catch {
    return false;
  }
};

const escapeChar = (char) => {
  if (char === '"' || char === '\\') return '\\' + char;
  return '\\u00' + char.charCodeAt(0).toString(16).padStart(2, '0');
};

const needsEscape = (code) => code < 0x20 || code === 0x22 || code === 0x5c;

const escapeText = (text) => {
  let result = '';
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    result += needsEscape(text.charCodeAt(i)) ? escapeChar(char) : char;
  }
  return result;
};

const isForbidden = (code) =>
  code < 0x20 || (code >= 0x7f && code <= 0x9f) || BIDI.has(code);

const hasForbidden = (text) => {
  for (const char of text) if (isForbidden(char.codePointAt(0))) return true;
  return false;
};

const writeString = (text) => {
  if (!text.isWellFormed()) fail('canonical/surrogate');
  if (text.normalize('NFC') !== text) fail('canonical/normalization');
  return '"' + escapeText(text) + '"';
};

const writeNumber = (value) => {
  if (!Number.isSafeInteger(value)) fail('canonical/number');
  if (value < 0 || Object.is(value, -0)) fail('canonical/number');
  return `${value}`;
};

const isPlain = (value) => {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

const writeValue = (value, depth) => {
  if (value === null) return 'null';
  if (value === true) return 'true';
  if (value === false) return 'false';
  if (typeof value === 'string') return writeString(value);
  if (typeof value === 'number') return writeNumber(value);
  if (typeof value !== 'object') fail('canonical/type');
  if (depth >= MAX_DEPTH) fail('canonical/depth');
  if (Array.isArray(value)) {
    const items = value.map((item) => writeValue(item, depth + 1));
    return '[' + items.join(',') + ']';
  }
  if (!isPlain(value)) fail('canonical/type');
  const names = Object.keys(value).sort();
  const members = names.map((name) => {
    if (!KEY.test(name)) fail('canonical/key');
    return writeString(name) + ':' + writeValue(value[name], depth + 1);
  });
  return '{' + members.join(',') + '}';
};

const canonicalText = (value) => writeValue(value, 0);

const canonical = (value, maxBytes = DEFAULT_MAX_BYTES) => {
  const bytes = utf8(canonicalText(value));
  if (bytes.length > maxBytes) fail('canonical/oversize');
  return bytes;
};

const parseCanonical = (input, maxBytes = DEFAULT_MAX_BYTES) => {
  const isText = typeof input === 'string';
  if (!isText && !(input instanceof Uint8Array)) fail('canonical/type');
  const bytes = isText ? utf8(input) : input;
  if (bytes.length > maxBytes) fail('canonical/oversize');
  let text = '';
  try {
    text = decoder.decode(bytes);
  } catch {
    return fail('canonical/utf8');
  }
  let value = null;
  try {
    value = JSON.parse(text);
  } catch {
    return fail('canonical/syntax');
  }
  if (canonicalText(value) !== text) fail('canonical/not-canonical');
  return value;
};

const checkPurpose = (purpose) => {
  if (!PURPOSES.has(purpose)) fail('purpose/unknown');
};

const prefix = (purpose) => {
  checkPurpose(purpose);
  return utf8('xxii/v1/' + purpose + '\0');
};

const domainBytes = (purpose, bytes) => concat(prefix(purpose), bytes);

const signedBytes = (purpose, body, maxBytes) =>
  domainBytes(purpose, canonical(body, maxBytes));

const isUserText = (text, maxBytes, maxPoints) => {
  if (typeof text !== 'string' || text.length === 0) return false;
  if (!text.isWellFormed() || text.normalize('NFC') !== text) return false;
  if (hasForbidden(text)) return false;
  if (utf8(text).length > maxBytes) return false;
  return [...text].length <= maxPoints;
};

const isPlainObject = (value) =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  isPlain(value);

const isCount = (value, max = Number.MAX_SAFE_INTEGER) =>
  Number.isSafeInteger(value) && value >= 0 && value <= max;

const hasExactKeys = (value, names) => {
  if (!isPlainObject(value)) return false;
  const keys = Object.keys(value).sort();
  const expected = names.toSorted();
  return (
    keys.length === expected.length && keys.every((k, i) => k === expected[i])
  );
};

export {
  PURPOSES,
  MAX_DEPTH,
  coded,
  fail,
  utf8,
  concat,
  b64u,
  unb64u,
  hex,
  unhex,
  isB64u,
  isHex,
  canonicalText,
  canonical,
  parseCanonical,
  prefix,
  domainBytes,
  signedBytes,
  isUserText,
  isPlainObject,
  hasExactKeys,
  isCount,
};
