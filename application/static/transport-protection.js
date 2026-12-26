import { formatTag, t } from './locale.js';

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
const HOST = /^[^\s/?#@\\]+$/;

const BLOCKED_DETAIL = {
  EUNTRUSTED: {
    node: 'protection.blocked.nodeKey',
    peer: 'protection.blocked.peerKey',
  },
  EPROTECTION: {
    node: 'protection.blocked.nodeSupport',
    peer: 'protection.blocked.peerSupport',
  },
  EHANDSHAKE: { any: 'protection.blocked.handshake' },
  ERECORD: { any: 'protection.blocked.record' },
  EUNENCRYPTED: { any: 'protection.blocked.unencrypted' },
};

const PEER_LABELS = {
  verified: {
    direct: 'protection.peer.verified.direct',
    relay: 'protection.peer.verified.relay',
    other: 'protection.peer.verified.other',
  },
  unverified: {
    direct: 'protection.peer.unverified.direct',
    relay: 'protection.peer.unverified.relay',
    other: 'protection.peer.unverified.other',
  },
};

const PEER_DETAIL = {
  verified: 'protection.peer.verified.detail',
  unverified: 'protection.peer.unverified.detail',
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
  const detail = t(table[kind === 'node' ? 'node' : 'peer'] ?? table.any);
  const review = kind === 'node' && code === 'EUNTRUSTED';
  const label = t('protection.blocked', { code });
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
  const label = t(PEER_LABELS[group][route || 'other']);
  const level = trust ? 'protected' : 'basic';
  return create({ kind, level, label, detail: t(PEER_DETAIL[group]) });
};

const nameOf = (hops) => {
  const hop = hops.find(({ name }) => typeof name === 'string' && name);
  return hop?.name ?? '';
};

const serverLabel = (kind, name, isPlain) => {
  if (kind === 'node') {
    return name
      ? t('protection.server.named', { name })
      : t('protection.server');
  }
  const subject = name
    ? t('protection.connection.named', { name })
    : t('protection.connection');
  return isPlain ? subject : t('protection.connection.tls', { subject });
};

const warningText = (hops, name) => {
  const isUnknown = hops.some(({ link }) => link === 'unknown');
  if (isUnknown) return t('protection.unknown');
  const readable = t('protection.readable');
  if (!name) return t('protection.unencrypted.server', { readable });
  return t('protection.unencrypted', { name, readable });
};

const describeServer = (kind, facts, development, pinned) => {
  const { hops, endpoint } = facts;
  const isTrusted = kind === 'node' && isPinned(endpoint, pinned);
  const network = hops.filter((hop) => !isLocalHop(hop));
  if (network.length === 0) {
    return create({ kind, level: 'local', label: t('protection.local') });
  }
  const name = nameOf(network);
  const plain = network.filter((hop) => !isEncrypted(hop));
  const label = serverLabel(kind, name, plain.length > 0);
  const flags = { kind, label };
  const isSealed = isSealedAll(endpoint) && (kind !== 'node' || isTrusted);
  if (plain.length === 0 && isTrusted) {
    const trusted = name
      ? t('protection.trusted.named', { name })
      : t('protection.trusted');
    const detail = t('protection.trustedDetail');
    return create({ ...flags, label: trusted, level: 'basic', detail });
  }
  if (plain.length === 0 || isSealed) {
    const detail = isSealed
      ? t('protection.sealed')
      : t('protection.tlsDetail');
    return create({ ...flags, level: 'basic', detail });
  }
  const origins = originsOf(development);
  if (plain.every((hop) => isExempt(hop, origins))) {
    return create({
      ...flags,
      level: 'development',
      detail: t('protection.localServer'),
    });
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
    return create({ kind, level: 'idle', label: t('protection.notConnected') });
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
  const label = t('protection.application');
  return create({ kind: 'application', level: 'protected', label });
};

const describeConnecting = (kind = 'mesh') =>
  create({ kind, level: 'idle', label: t('protection.connecting') });

const describeRetry = (until, now = Date.now()) => {
  if (!Number.isFinite(until) || until <= 0) return '';
  if (until <= now) return t('protection.retry.now');
  const time = new Intl.DateTimeFormat(formatTag(), {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(until);
  return t('protection.retry.at', { time });
};

const describeRelayedMedia = (name) => {
  if (typeof name === 'string' && name) {
    return t('protection.relay.named', { name });
  }
  return t('protection.relay');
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

export { DEVELOPMENT, describeTransport, describeApplication };
export { describeRelayedMedia, describeConnecting, describeRetry, worstOf };
