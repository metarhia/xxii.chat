const KB = 1024;
const INSTALL = new Map([
  ['xxii:since', 32],
  ['xxii:sidebar', 16],
  ['xxii:devices', 4 * KB],
  ['xxii:storage-persist', 16],
  ['xxii:device', 64],
  ['xxii:lock', 64],
  ['xxii:cloud-speech', 8],
  ['xxii:language', 16],
]);
const ACCOUNT = new Map([
  ['xxii:settings', 4 * KB],
  ['xxii:call-settings', 4 * KB],
  ['xxii:devices-seen', 64 * KB],
  ['xxii:recovery-reminder', 128],
]);
const PRIVATE = new Map([
  ['xxii:ice', 64 * KB],
  ['xxii:destinations', 128 * KB],
]);
const PREFIXES = [
  ['xxii:call-volume:', 'account', 32, 128],
  ['xxii:speech-language:', 'account', 32, 35],
  ['xxii:conflicts:', 'account', 256, 128],
  ['xxii:drafts:', 'account', 128 * KB, 384],
  ['xxii:mention-drafts:', 'account', 64 * KB, 384],
  ['xxii:contact-trust:', 'private', 16 * KB, 64],
  ['xxii:published-recordings:', 'private', 512 * KB, 128],
];
const HEX64 = /^[0-9a-f]{64}$/;
const hasControl = (value) => {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  return false;
};

const preferenceKey = (key) => {
  if (typeof key !== 'string' || key.length > 410 || !key.isWellFormed()) {
    return null;
  }
  if (INSTALL.has(key)) return { group: 'install', limit: INSTALL.get(key) };
  if (ACCOUNT.has(key)) return { group: 'account', limit: ACCOUNT.get(key) };
  if (PRIVATE.has(key)) return { group: 'private', limit: PRIVATE.get(key) };
  for (const [prefix, group, limit, max] of PREFIXES) {
    if (!key.startsWith(prefix)) continue;
    const name = key.slice(prefix.length);
    if (!name || name.length > max || hasControl(name)) return null;
    if (prefix === 'xxii:contact-trust:' && !HEX64.test(name)) return null;
    return { group, limit };
  }
  return null;
};

export { preferenceKey };
