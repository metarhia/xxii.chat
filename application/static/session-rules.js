import { b64u, unb64u } from './canonical.js';

const SESSION_TYPE = 'xxii:session';
const SESSION_CHANNEL = 'xxii:session';
const LOCK_KEY = 'xxii:lock';
const LOCK_DEFAULTS = Object.freeze({ idle: 15 * 60 * 1000, sleep: true });
const IDLE_CHOICES = [0, 60000, 300000, 900000, 1800000, 3600000, 14400000];
const SKEW_MS = 5000;
const ACTIVITY_MS = 10000;
const PARTICIPANTS_MS = 5000;
const MIN_PASSWORD = 8;
const ITERATIONS = 600000;
const SALT_BYTES = 16;
const FREE_ATTEMPTS = 5;
const MAX_DELAY_MS = 5 * 60 * 1000;
const encoder = new TextEncoder();

const parsed = (text) => {
  if (typeof text !== 'string') return text;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const lockSettingsOf = (text) => {
  const value = parsed(text);
  const source = value && typeof value === 'object' ? value : {};
  const idle = IDLE_CHOICES.includes(source.idle)
    ? source.idle
    : LOCK_DEFAULTS.idle;
  const sleep =
    typeof source.sleep === 'boolean' ? source.sleep : LOCK_DEFAULTS.sleep;
  return { idle, sleep };
};

const lockText = (settings) => JSON.stringify(lockSettingsOf(settings));

const skewOf = (clock = globalThis) =>
  clock.Date.now() - clock.performance.now();

const sessionProblem = (session, policy, { now, skew }) => {
  if (!session) return 'none';
  if (policy.idle > 0 && now >= session.lastActivity + policy.idle) {
    return 'idle';
  }
  if (policy.sleep && Math.abs(skew - session.skew0) > SKEW_MS) return 'sleep';
  return '';
};

const deadlineOf = (session, policy) =>
  policy.idle > 0 ? session.lastActivity + policy.idle : Infinity;

const retryDelay = (failures) => {
  if (failures < FREE_ATTEMPTS) return 0;
  const doubling = 2 ** (failures - FREE_ATTEMPTS);
  return Math.min(1000 * doubling, MAX_DELAY_MS);
};

const isPassword = (password) =>
  typeof password === 'string' &&
  [...password.normalize('NFC')].length >= MIN_PASSWORD;

const newDerivation = (crypto = globalThis.crypto) => {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  return {
    name: 'PBKDF2',
    hash: 'SHA-256',
    iterations: ITERATIONS,
    salt: b64u(salt),
  };
};

const isDerivation = (derivation) => {
  if (!derivation || typeof derivation !== 'object') return false;
  const { name, hash, iterations, salt } = derivation;
  if (name !== 'PBKDF2' || hash !== 'SHA-256') return false;
  if (!Number.isSafeInteger(iterations) || iterations < 1) return false;
  try {
    return unb64u(salt).length === SALT_BYTES;
  } catch {
    return false;
  }
};

const isCurrentDerivation = (derivation) =>
  isDerivation(derivation) && derivation.iterations >= ITERATIONS;

const deriveUnlockKey = async (password, derivation) => {
  if (!isPassword(password)) throw new RangeError('Password is too short');
  if (!isDerivation(derivation)) throw new TypeError('Invalid derivation');
  const { subtle } = globalThis.crypto;
  const bytes = encoder.encode(password.normalize('NFC'));
  const base = await subtle.importKey('raw', bytes, 'PBKDF2', false, [
    'deriveKey',
  ]);
  const params = {
    name: 'PBKDF2',
    hash: derivation.hash,
    iterations: derivation.iterations,
    salt: unb64u(derivation.salt),
  };
  const aes = { name: 'AES-GCM', length: 256 };
  return subtle.deriveKey(params, base, aes, false, ['encrypt', 'decrypt']);
};

const sessionError = (code, message, fields = {}) => {
  const error = new Error(message);
  error.code = code;
  Object.assign(error, fields);
  return error;
};

const lockedError = () => sessionError('ELOCKED', 'Storage is locked');

const lockedResponse = () =>
  new Response('Storage is locked', {
    status: 423,
    headers: { 'Cache-Control': 'no-store' },
  });

export { SESSION_TYPE, SESSION_CHANNEL, LOCK_KEY, LOCK_DEFAULTS, IDLE_CHOICES };
export { SKEW_MS, ACTIVITY_MS, PARTICIPANTS_MS, MIN_PASSWORD, MAX_DELAY_MS };
export { lockSettingsOf, lockText, skewOf, sessionProblem, deadlineOf };
export { retryDelay, newDerivation, isDerivation, isCurrentDerivation };
export { deriveUnlockKey, sessionError, lockedError, lockedResponse };
