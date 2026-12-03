import { fail, b64u, unb64u, hex, unhex, utf8, concat } from './canonical.js';
import { randomBytes } from './suite.js';
import {
  isEventId,
  isDeviceId,
  isUserId,
  isRandomId,
  randomId,
} from './ids.js';

const VERSION = 1;
const DEFAULT_TTL_MS = 5 * 60 * 1000;
const MIN_TTL_MS = 60 * 1000;
const MAX_TTL_MS = 30 * 60 * 1000;
const SECRET_BYTES = 16;
const CODE_DIGITS = 8;
const ORIGIN_MAX = 120;
const HEADER_BYTES = 141;
const TEXT_PREFIX = 'xxii1:';
const LINK_KEY = 'pair=';

const METHODS = ['qr', 'link', 'code', 'fingerprint'];
const SECRET_METHODS = ['qr', 'link'];
const PRESETS = ['interactive', 'storage', 'relay'];
const HISTORIES = ['full', 'none'];
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const CODE_LIMIT = Math.floor(2 ** 32 / 10 ** CODE_DIGITS) * 10 ** CODE_DIGITS;

const isSecretMethod = (method) => SECRET_METHODS.includes(method);

const isOrigin = (text) => {
  const isText = typeof text === 'string';
  if (!isText || text.length === 0 || text.length > ORIGIN_MAX) return false;
  let url = null;
  try {
    url = new URL(text);
  } catch {
    return false;
  }
  if (url.origin !== text || url.username || url.password) return false;
  if (url.protocol === 'https:') return true;
  return url.protocol === 'http:' && LOOPBACK.has(url.hostname);
};

const checkOrigin = (text) => {
  if (!isOrigin(text)) fail('invite/origin');
  return text;
};

const checkTtl = (ttl) => {
  const isCount = Number.isSafeInteger(ttl);
  if (!isCount || ttl < MIN_TTL_MS || ttl > MAX_TTL_MS) fail('invite/ttl');
  return ttl;
};

const checkInvitation = (invite, now) => {
  const isSecret = isSecretMethod(invite.method);
  if (invite.v !== VERSION) fail('invite/version');
  if (!METHODS.includes(invite.method)) fail('invite/method');
  if (!isRandomId(invite.id)) fail('invite/id');
  if (!isUserId(invite.user)) fail('invite/user');
  if (!isDeviceId(invite.admin)) fail('invite/admin');
  if (!isEventId(invite.head)) fail('invite/head');
  checkOrigin(invite.origin);
  if (!Number.isSafeInteger(invite.exp)) fail('invite/exp');
  if (!PRESETS.includes(invite.preset)) fail('invite/preset');
  if (!HISTORIES.includes(invite.history)) fail('invite/history');
  const hasSecret = invite.secret !== null;
  if (isSecret !== hasSecret) fail('invite/secret');
  if (hasSecret) unb64u(invite.secret, SECRET_BYTES);
  if (now !== undefined && invite.exp <= now) fail('invite/expired');
  return invite;
};

const createInvitation = (options) => {
  const { method, user, admin, head, origin } = options;
  const { ttl = DEFAULT_TTL_MS, now = Date.now() } = options;
  const { preset = 'interactive', history = 'full' } = options;
  const { id = randomId(), random = randomBytes } = options;
  checkTtl(ttl);
  const isSecret = isSecretMethod(method);
  const secret = isSecret ? b64u(random(SECRET_BYTES)) : null;
  const exp = now + ttl;
  const invite = {
    v: VERSION,
    method,
    id,
    user,
    admin,
    head,
    origin,
    exp,
    preset,
    history,
    secret,
  };
  return checkInvitation(invite, now);
};

const encodeBinary = (invite) => {
  if (invite.secret === null) fail('invite/secret');
  const origin = utf8(invite.origin);
  const head = new Uint8Array(HEADER_BYTES);
  const view = new DataView(head.buffer);
  head[0] = VERSION;
  head[1] = SECRET_METHODS.indexOf(invite.method);
  head[2] = PRESETS.indexOf(invite.preset);
  head[3] = HISTORIES.indexOf(invite.history);
  head.set(unb64u(invite.id, 16), 4);
  head.set(unb64u(invite.secret, SECRET_BYTES), 20);
  head.set(unhex(invite.user, 32), 36);
  head.set(unhex(invite.admin, 32), 68);
  head.set(unhex(invite.head, 32), 100);
  view.setBigUint64(132, BigInt(invite.exp));
  head[140] = origin.length;
  return concat(head, origin);
};

const decodeOrigin = (bytes) => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return fail('invite/origin');
  }
};

const decodeBinary = (bytes) => {
  const isShort = bytes.length < HEADER_BYTES;
  if (isShort || bytes.length !== HEADER_BYTES + bytes[140]) {
    fail('invite/length');
  }
  if (bytes[0] !== VERSION) fail('invite/version');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const exp = Number(view.getBigUint64(132));
  const origin = decodeOrigin(bytes.subarray(HEADER_BYTES));
  return {
    v: VERSION,
    method: SECRET_METHODS[bytes[1]],
    id: b64u(bytes.subarray(4, 20)),
    user: hex(bytes.subarray(36, 68)),
    admin: hex(bytes.subarray(68, 100)),
    head: hex(bytes.subarray(100, 132)),
    origin,
    exp,
    preset: PRESETS[bytes[2]],
    history: HISTORIES[bytes[3]],
    secret: b64u(bytes.subarray(20, 36)),
  };
};

const encodeInvitation = (invite) => {
  checkInvitation(invite);
  return TEXT_PREFIX + b64u(encodeBinary(invite));
};

const parseInvitation = (text, now) => {
  const isText = typeof text === 'string';
  if (!isText || !text.startsWith(TEXT_PREFIX)) fail('invite/format');
  if (text.length > 512) fail('invite/size');
  const bytes = unb64u(text.slice(TEXT_PREFIX.length));
  return checkInvitation(decodeBinary(bytes), now);
};

const invitationLink = (invite) => {
  const payload = b64u(encodeBinary(checkInvitation(invite)));
  return `${invite.origin}/#${LINK_KEY}${payload}`;
};

const parseInvitationLink = (text, options = {}) => {
  const { origin, now } = options;
  const isText = typeof text === 'string';
  if (!isText || text.length > 640) fail('invite/size');
  let url = null;
  try {
    url = new URL(text);
  } catch {
    return fail('invite/link');
  }
  const isFlat = url.pathname === '/' && url.search === '';
  if (!isFlat || url.username || url.password) fail('invite/link');
  const key = `#${LINK_KEY}`;
  if (!url.hash.startsWith(key)) fail('invite/link');
  checkOrigin(url.origin);
  const bytes = unb64u(url.hash.slice(key.length));
  const invite = checkInvitation(decodeBinary(bytes), now);
  if (invite.origin !== url.origin) fail('invite/origin');
  if (origin !== undefined && invite.origin !== origin) fail('invite/other');
  return invite;
};

const linkFragment = (text) => {
  const index = typeof text === 'string' ? text.indexOf('#') : -1;
  return index === -1 ? '' : text.slice(index);
};

const randomBelow = (limit, random) => {
  for (;;) {
    const bytes = random(4);
    const view = new DataView(bytes.buffer, bytes.byteOffset, 4);
    const value = view.getUint32(0);
    if (value < limit) return value;
  }
};

const createCode = (random = randomBytes) => {
  const value = randomBelow(CODE_LIMIT, random) % 10 ** CODE_DIGITS;
  return `${value}`.padStart(CODE_DIGITS, '0');
};

const isCode = (code) => typeof code === 'string' && /^\d{8}$/.test(code);

const formatCode = (code) => {
  if (!isCode(code)) fail('invite/code');
  return `${code.slice(0, 4)} ${code.slice(4)}`;
};

const parseCode = (text) => {
  const isText = typeof text === 'string' && text.length <= 32;
  const plain = isText ? text.replace(/[\s-]/g, '') : '';
  if (!isCode(plain)) fail('invite/code');
  return plain;
};

const codeTarget = ({ origin, method = 'code' }) => {
  checkOrigin(origin);
  if (isSecretMethod(method) || !METHODS.includes(method)) {
    fail('invite/method');
  }
  return { v: VERSION, method, origin };
};

export {
  VERSION,
  DEFAULT_TTL_MS,
  MIN_TTL_MS,
  MAX_TTL_MS,
  SECRET_BYTES,
  CODE_DIGITS,
  METHODS,
  SECRET_METHODS,
  PRESETS,
  isSecretMethod,
  isOrigin,
  checkInvitation,
  createInvitation,
  encodeInvitation,
  parseInvitation,
  invitationLink,
  parseInvitationLink,
  linkFragment,
  createCode,
  formatCode,
  isCode,
  parseCode,
  codeTarget,
};
