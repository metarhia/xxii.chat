import { isDeviceId, isUserId } from './ids.js';

const MAX_NOTES = 64;
const MAX_HOPS = 8;
const MAX_TEXT = 128;
const NOTE_STATES = ['linked', 'failed', 'connecting'];
const LINKS = [
  'websocket',
  'http',
  'webrtc',
  'service-worker',
  'rtc-bridge',
  'port',
  'unknown',
];
const ENCRYPTIONS = ['none', 'tls', 'dtls'];
const AUTHENTICATIONS = ['none', 'certificate', 'fingerprint', 'verified'];
const ROUTES = ['direct', 'relay', 'unknown', ''];
const STATES = ['off', 'pending', 'established', 'unavailable', 'failed'];
const CODES = [
  '',
  'EPROTECTION',
  'EUNTRUSTED',
  'EHANDSHAKE',
  'ERECORD',
  'EUNENCRYPTED',
];
const SEALINGS = ['selected', 'all', ''];
const BINDINGS = ['dtls', 'none'];

const isRecord = (value) => typeof value === 'object' && value !== null;

const isText = (value) => typeof value === 'string' && value.length <= MAX_TEXT;

const readHop = (value) => {
  if (!isRecord(value)) return null;
  const { link, network, encryption, authenticated } = value;
  const { name, loopback, route } = value;
  const isValid =
    LINKS.includes(link) &&
    typeof network === 'boolean' &&
    ENCRYPTIONS.includes(encryption) &&
    AUTHENTICATIONS.includes(authenticated) &&
    isText(name) &&
    typeof loopback === 'boolean' &&
    ROUTES.includes(route);
  if (!isValid) return null;
  return {
    link,
    network,
    encryption,
    authenticated,
    name,
    loopback,
    route,
  };
};

const readPeer = (value) => {
  if (value === null || value === undefined) return { ok: true, peer: null };
  const isValid = isRecord(value) && typeof value.verified === 'boolean';
  return { ok: isValid, peer: isValid ? { verified: value.verified } : null };
};

const readEndpoint = (value) => {
  if (!isRecord(value)) return null;
  const { state, code, sealing, binding } = value;
  const { ok, peer } = readPeer(value.peer);
  const isValid =
    ok &&
    STATES.includes(state) &&
    CODES.includes(code) &&
    SEALINGS.includes(sealing) &&
    BINDINGS.includes(binding);
  return isValid ? { state, code, sealing, binding, peer } : null;
};

const readProtection = (value) => {
  if (!isRecord(value) || !Array.isArray(value.hops)) return null;
  const isBounded = value.hops.length > 0 && value.hops.length <= MAX_HOPS;
  if (!isBounded) return null;
  const hops = value.hops.map(readHop);
  const endpoint = readEndpoint(value.endpoint);
  if (hops.includes(null) || endpoint === null) return null;
  return { hops, endpoint };
};

const readUntil = (value) =>
  Number.isSafeInteger(value) && value >= 0 ? value : 0;

const readNote = (value) => {
  if (!isRecord(value) || !isDeviceId(value.device)) return null;
  const { device, state } = value;
  if (!NOTE_STATES.includes(state)) return null;
  const owner = isUserId(value.owner) ? value.owner : '';
  const until = readUntil(value.until);
  if (state === 'connecting') {
    return { device, state, protection: null, owner: '', until: 0 };
  }
  const protection = readProtection(value.protection);
  if (protection === null) return null;
  const isFailed = state === 'failed';
  return {
    device,
    state,
    protection,
    owner: isFailed ? '' : owner,
    until: isFailed ? until : 0,
  };
};

const readNotes = (list) => {
  if (!Array.isArray(list)) return [];
  const found = new Map();
  for (const value of list.slice(0, MAX_NOTES)) {
    const note = readNote(value);
    if (note !== null && !found.has(note.device)) found.set(note.device, note);
  }
  return [...found.values()];
};

export { MAX_NOTES, MAX_HOPS, readNote, readNotes };
