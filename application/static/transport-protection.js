const DEVELOPMENT = Object.freeze({ origins: Object.freeze([]) });

const LEVELS = [
  'idle',
  'local',
  'protected',
  'basic',
  'development',
  'warning',
  'blocked',
];
const LOCAL_LINKS = ['service-worker', 'rtc-bridge', 'port'];
const ENCRYPTIONS = ['tls', 'dtls'];
const SEALED = 'All traffic is sealed in the endpoint session.';
const TRUSTED_DETAIL =
  'The server key matches the pinned key. Ordinary traffic is encrypted ' +
  'by TLS only, and the server can read it.';
const TLS_DETAIL =
  'Encrypted in transit by TLS; the server can read ordinary traffic.';
const LOCAL_SERVER = 'Unencrypted local development server.';
const READABLE = 'Anyone on the network can read and change what is sent.';
const UNKNOWN_WARNING =
  'The path of this connection is unknown and may be unencrypted.';
const HOST = /^[^\s/?#@\\]+$/;

const BLOCKED_DETAIL = {
  EUNTRUSTED: {
    node: 'The server key was not accepted.',
    peer: 'The peer key was not accepted.',
  },
  EPROTECTION: {
    node: 'The server does not support protected sessions.',
    peer: 'The peer does not support protected sessions.',
  },
  EHANDSHAKE: { any: 'The secure handshake failed.' },
  ERECORD: { any: 'A protected message could not be opened.' },
  EUNENCRYPTED: { any: 'The connection is not encrypted.' },
};

const PEER_LABELS = {
  verified: {
    direct: 'Direct, end-to-end encrypted',
    relay: 'Through a relay that sees only encrypted data',
    other: 'End-to-end encrypted, route unknown',
  },
  unverified: {
    direct: 'Direct connection, peer not verified',
    relay: 'Through a relay, peer not verified',
    other: 'Peer connection, peer not verified',
  },
};

const PEER_DETAIL = {
  verified: 'The peer key was verified.',
  unverified: 'Encrypted in transit, but the peer is not verified.',
};

const create = (fields) => {
  const base = { kind: '', level: 'idle', label: '', detail: '' };
  const flags = { warning: '', blocking: false, retry: false };
  const extra = { review: false, code: '' };
  return Object.freeze({ ...base, ...flags, ...extra, ...fields });
};

const httpOriginOf = (text) => {
  if (typeof text !== 'string') return '';
  try {
    const url = new URL(text);
    return url.protocol === 'http:' ? url.origin : '';
  } catch {
    return '';
  }
};

const originsOf = (development) => {
  const list = development?.origins;
  const origins = new Set();
  if (!Array.isArray(list)) return origins;
  for (const text of list) {
    const origin = httpOriginOf(text);
    if (origin) origins.add(origin);
  }
  return origins;
};

const hopOriginOf = (hop) => {
  const { name } = hop;
  if (typeof name !== 'string' || !HOST.test(name)) return '';
  return httpOriginOf(`http://${name}`);
};

const isExempt = (hop, origins) => {
  if (hop.loopback !== true) return false;
  const origin = hopOriginOf(hop);
  return origin !== '' && origins.has(origin);
};

const isRecord = (value) => typeof value === 'object' && value !== null;

const unknownHop = () => ({ link: 'unknown', network: true, name: '' });

const factsOf = (protection) => {
  const list = Array.isArray(protection?.hops) ? protection.hops : [];
  const hops = list.map((hop) => (isRecord(hop) ? hop : unknownHop()));
  const endpoint = isRecord(protection?.endpoint) ? protection.endpoint : {};
  return { hops: hops.length > 0 ? hops : [unknownHop()], endpoint };
};

const isLocalHop = (hop) =>
  hop.network === false && LOCAL_LINKS.includes(hop.link);

const isEncrypted = (hop) => ENCRYPTIONS.includes(hop.encryption);

const isVerifiedPeer = (endpoint) =>
  endpoint.state === 'established' && endpoint.peer?.verified === true;

const isSealedAll = (endpoint) =>
  isVerifiedPeer(endpoint) && endpoint.sealing === 'all';

const isRefused = (kind, { state, code }) =>
  kind === 'node' && state === 'unavailable' && code === 'EPROTECTION';

const blockedCode = (endpoint, kind) => {
  const { state, code } = endpoint;
  if (state === 'failed') return code || 'EHANDSHAKE';
  if (isRefused(kind, endpoint)) return code;
  return state === 'off' && code === 'EUNENCRYPTED' ? code : '';
};

const isPinned = (endpoint, pinned) =>
  isVerifiedPeer(endpoint) &&
  typeof pinned === 'string' &&
  pinned !== '' &&
  endpoint.peer.fingerprint === pinned;

const describeBlocked = (kind, code, canRetry) => {
  const table = BLOCKED_DETAIL[code] ?? BLOCKED_DETAIL.EHANDSHAKE;
  const detail = table[kind === 'node' ? 'node' : 'peer'] ?? table.any;
  const review = kind === 'node' && code === 'EUNTRUSTED';
  const label = `Connection blocked (${code})`;
  const flags = { blocking: true, retry: canRetry, review, code };
  return create({ kind, level: 'blocked', label, detail, ...flags });
};

const describePeer = (kind, hop, endpoint) => {
  const isBound = endpoint.binding === 'dtls';
  const isTrusted = hop.authenticated === 'verified' && isBound;
  const trust = isTrusted && isVerifiedPeer(endpoint);
  const group = trust ? 'verified' : 'unverified';
  const route =
    hop.route === 'direct' || hop.route === 'relay' ? hop.route : '';
  const label = PEER_LABELS[group][route || 'other'];
  const level = trust ? 'protected' : 'basic';
  return create({ kind, level, label, detail: PEER_DETAIL[group] });
};

const nameOf = (hops) => {
  const hop = hops.find(({ name }) => typeof name === 'string' && name);
  return hop?.name ?? '';
};

const serverLabel = (kind, name, isPlain) => {
  if (kind === 'node') {
    return name
      ? `Server ${name}, identity not verified`
      : 'Server, identity not verified';
  }
  const subject = `Connection to ${name || 'the server'}`;
  return isPlain ? subject : `${subject}, encrypted in transit only`;
};

const warningText = (hops, name) => {
  const isUnknown = hops.some(({ link }) => link === 'unknown');
  if (isUnknown) return UNKNOWN_WARNING;
  const subject = name || 'the server';
  return `Unencrypted connection to ${subject}. ${READABLE}`;
};

const describeServer = (kind, facts, development, pinned) => {
  const { hops, endpoint } = facts;
  const isTrusted = kind === 'node' && isPinned(endpoint, pinned);
  const network = hops.filter((hop) => !isLocalHop(hop));
  if (network.length === 0) {
    return create({ kind, level: 'local', label: 'On this device' });
  }
  const name = nameOf(network);
  const plain = network.filter((hop) => !isEncrypted(hop));
  const label = serverLabel(kind, name, plain.length > 0);
  const flags = { kind, label };
  const isSealed = isSealedAll(endpoint) && (kind !== 'node' || isTrusted);
  if (plain.length === 0 && isTrusted) {
    const trusted = name ? `Trusted server ${name}` : 'Trusted server';
    const detail = TRUSTED_DETAIL;
    return create({ ...flags, label: trusted, level: 'basic', detail });
  }
  if (plain.length === 0 || isSealed) {
    const detail = isSealed ? SEALED : TLS_DETAIL;
    return create({ ...flags, level: 'basic', detail });
  }
  const origins = originsOf(development);
  if (plain.every((hop) => isExempt(hop, origins))) {
    return create({ ...flags, level: 'development', detail: LOCAL_SERVER });
  }
  const warning = warningText(plain, name);
  return create({ ...flags, level: 'warning', warning });
};

const describeTransport = (protection, options = {}) => {
  const { kind = 'ordinary', connected = true } = options;
  const { development = DEVELOPMENT, canRetry = true, pinned = '' } = options;
  const facts = factsOf(protection);
  const code = blockedCode(facts.endpoint, kind);
  const isRefusedNode = kind === 'node' && code !== '';
  if (!connected && !isRefusedNode) {
    return create({ kind, level: 'idle', label: 'Not connected' });
  }
  if (code) return describeBlocked(kind, code, canRetry);
  const network = facts.hops.filter((hop) => !isLocalHop(hop));
  const hop = network[0];
  const isPeer = network.length === 1 && hop.link === 'webrtc';
  if (isPeer && hop.encryption === 'dtls') {
    return describePeer(kind, hop, facts.endpoint);
  }
  return describeServer(kind, facts, development, pinned);
};

const describeApplication = (isEncrypted) => {
  if (isEncrypted !== true) return null;
  const label = 'End-to-end encrypted; the server stores ciphertext';
  return create({ kind: 'application', level: 'protected', label });
};

const describeConnecting = (kind = 'mesh') =>
  create({ kind, level: 'idle', label: 'Connecting…' });

const describeRetry = (until, now = Date.now()) => {
  if (!Number.isFinite(until) || until <= 0) return '';
  if (until <= now) return 'Retrying now.';
  const options = { hour: '2-digit', minute: '2-digit', second: '2-digit' };
  const time = new Date(until).toLocaleTimeString([], options);
  return `Automatic retry at ${time}.`;
};

const describeRelayedMedia = (name) => {
  const who = typeof name === 'string' && name ? name : 'a participant';
  return `via ${who}, who can see and hear it`;
};

const severityOf = (description) => LEVELS.indexOf(description.level);

const worstOf = (descriptions) => {
  let worst = null;
  for (const description of descriptions) {
    if (!worst || severityOf(description) > severityOf(worst)) {
      worst = description;
    }
  }
  return worst;
};

export {
  DEVELOPMENT,
  LEVELS,
  describeTransport,
  describeApplication,
  describeRelayedMedia,
  describeConnecting,
  describeRetry,
  worstOf,
};
