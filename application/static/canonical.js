import {
  base64urlToBytes,
  bytesToBase64url as b64u,
  bytesToHex as hex,
  concatBytes as concat,
  hasExactKeys as hasKeys,
  hexToBytes,
} from './metautil.js';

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
  'conversation',
  'auth',
  'auth-id',
  'invite',
  'pair-transcript',
  'pair-confirm',
  'pair-sas',
  'pair-sig',
  'pair-commit',
  'checkpoint',
  'keyset',
  'recover-pop',
  'recovery-key',
  'recovery-package',
  'file-manifest',
  'file-manifest-key',
  'file-chunk',
  'file-chunk-key',
  'file-plain',
  'file-details',
  'file-details-key',
  'leave-request',
  'device-pop',
  'account-read',
  'account-key',
  'chat-key',
  'chat-key-commit',
  'chat-id',
  'personal-key',
  'personal-name',
  'personal-live',
]);

const KEY = /^[a-z][A-Za-z0-9]{0,31}$/;
const B64U = /^[A-Za-z0-9_-]*$/;
const BIDI = new Set([
  0x061c, 0x200e, 0x200f, 0x2028, 0x2029, 0x202a, 0x202b, 0x202c, 0x202d,
  0x202e, 0x2066, 0x2067, 0x2068, 0x2069,
]);

const MAX_DEPTH = 6;
const DEFAULT_MAX_BYTES = 128 * 1024;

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

const codeOf = (error) => (typeof error?.code === 'string' ? error.code : '');

const utf8 = (text) => encoder.encode(text);

const isOtherLength = (bytes, length) => length >= 0 && bytes.length !== length;

const unb64u = (text, length = -1) => {
  if (typeof text !== 'string') fail('base64url/type');
  if (!B64U.test(text) || text.length % 4 === 1) fail('base64url/invalid');
  const bytes = base64urlToBytes(text);
  if (bytes === null) fail('base64url/non-canonical');
  if (isOtherLength(bytes, length)) fail('base64url/length');
  return bytes;
};

const unhex = (text, length = -1) => {
  if (typeof text !== 'string') fail('hex/type');
  const bytes = hexToBytes(text);
  if (bytes === null) fail('hex/invalid');
  if (isOtherLength(bytes, length)) fail('hex/length');
  return bytes;
};

const isB64u = (text, length = -1) => {
  const bytes = base64urlToBytes(text);
  return bytes !== null && !isOtherLength(bytes, length);
};

const isHex = (text, length = -1) => {
  const bytes = hexToBytes(text);
  return bytes !== null && !isOtherLength(bytes, length);
};

const escapeChar = (char) => {
  if (char === '"' || char === '\\') return `\\${char}`;
  return `\\u00${char.charCodeAt(0).toString(16).padStart(2, '0')}`;
};

const needsEscape = (code) => code < 0x20 || code === 0x22 || code === 0x5c;

const escapeText = (text) => {
  let result = '';
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (!needsEscape(text.charCodeAt(i))) continue;
    result += text.slice(start, i) + escapeChar(text[i]);
    start = i + 1;
  }
  return start === 0 ? text : result + text.slice(start);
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
  return `"${escapeText(text)}"`;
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
    return `[${items.join(',')}]`;
  }
  if (!isPlain(value)) fail('canonical/type');
  const names = Object.keys(value).sort();
  const members = names.map((name) => {
    if (!KEY.test(name)) fail('canonical/key');
    return `${writeString(name)}:${writeValue(value[name], depth + 1)}`;
  });
  return `{${members.join(',')}}`;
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
  let text;
  try {
    text = decoder.decode(bytes);
  } catch {
    return fail('canonical/utf8');
  }
  let value;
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
  return utf8(`xxii/v1/${purpose}\0`);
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

const hasExactKeys = (value, names) =>
  isPlainObject(value) && hasKeys(value, names);

export { coded, fail, codeOf, utf8, concat };
export { b64u, unb64u, hex, unhex, isB64u, isHex };
export { canonicalText, canonical, parseCanonical, prefix, domainBytes };
export { signedBytes, isUserText, isPlainObject, hasExactKeys, isCount };
