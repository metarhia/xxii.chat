import { fail, concat, b64u, hex } from './canonical.js';
import { hash } from './suite.js';
import { SECRET_BYTES, deriveKeys } from './recovery-keys.js';

const PACKAGE_VERSION = 1;
const PACKAGE_LABEL = 'XXII-RC1';
const CHECK_BYTES = 4;
const LABEL_FLAT = PACKAGE_LABEL.replace('-', '');
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

const fingerprintOf = async (signPublic) => {
  const digest = hex(await hash('recovery-package', signPublic));
  return digest.slice(0, 16).match(/.{4}/g).join(' ');
};

const encode32 = (bytes) => {
  let bits = 0;
  let value = 0;
  let text = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      text += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) text += ALPHABET[(value << (5 - bits)) & 31];
  return text;
};

const decode32 = (text, length) => {
  const bytes = new Uint8Array(length);
  let bits = 0;
  let value = 0;
  let at = 0;
  for (const char of text) {
    const index = ALPHABET.indexOf(char);
    if (index < 0) fail('package/alphabet');
    value = ((value << 5) | index) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      if (at >= length) fail('package/length');
      bytes[at++] = (value >>> (bits - 8)) & 255;
      bits -= 8;
    }
  }
  if (at !== length) fail('package/length');
  if ((value & ((1 << bits) - 1)) !== 0) fail('package/padding');
  return bytes;
};

const checkBytes = async (body) => {
  const digest = await hash('recovery-package', body);
  return digest.slice(0, CHECK_BYTES);
};

const exportPackage = async (secret) => {
  if (secret.length !== SECRET_BYTES) fail('recovery/secret');
  const body = concat(Uint8Array.of(PACKAGE_VERSION), secret);
  const bytes = concat(body, await checkBytes(body));
  const groups = encode32(bytes).match(/.{1,5}/g);
  return `${PACKAGE_LABEL}-${groups.join('-')}`;
};

const importPackage = async (text) => {
  if (typeof text !== 'string' || text.length > 256) fail('package/text');
  const clean = text.toUpperCase().replace(/[\s-]/g, '');
  if (!clean.startsWith(LABEL_FLAT)) fail('package/label');
  const body = clean.slice(LABEL_FLAT.length);
  const total = 1 + SECRET_BYTES + CHECK_BYTES;
  if (Math.ceil((total * 8) / 5) !== body.length) fail('package/length');
  const bytes = decode32(body, total);
  if (bytes[0] !== PACKAGE_VERSION) fail('package/version');
  const payload = bytes.slice(0, 1 + SECRET_BYTES);
  const expected = await checkBytes(payload);
  const isValid = expected.every((b, i) => b === bytes[payload.length + i]);
  if (!isValid) fail('package/checksum');
  return payload.slice(1);
};

const isSameKey = (text, bytes) => text === b64u(bytes);

const rehearse = async (packageText, state, registered) => {
  const secret = await importPackage(packageText);
  const keys = await deriveKeys(secret);
  const fingerprint = await fingerprintOf(keys.sign.publicKey);
  return {
    fingerprint,
    registered,
    matchesSign: isSameKey(state.recovery.sign, keys.sign.publicKey),
    matchesEnc: isSameKey(state.recovery.enc, keys.enc.publicKey),
  };
};

export { fingerprintOf, exportPackage, importPackage, rehearse };
