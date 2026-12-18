import { coded, fail, b64u, utf8 } from './canonical.js';

const SIGN_LABELS = ['metacom/1 initiator', 'metacom/1 responder'];
const HASH_BYTES = 32;
const VERIFY_MS = 8000;
const ALGORITHM = 'Ed25519';
const PEER_ROLES = { initiator: 'responder', responder: 'initiator' };

const LABELS = SIGN_LABELS.map(utf8);

const startsWith = (bytes, head) => head.every((byte, i) => bytes[i] === byte);

const isHandshakeInput = (bytes) =>
  bytes instanceof Uint8Array &&
  LABELS.some(
    (label) =>
      bytes.length === label.length + HASH_BYTES && startsWith(bytes, label),
  );

const isBinding = (binding) => {
  if (typeof binding !== 'string') return false;
  const parts = binding.split('|');
  const [kind, ...prints] = parts;
  return parts.length === 3 && kind === 'dtls' && prints.every((p) => p !== '');
};

const rawKeyOf = async (key) =>
  b64u(new Uint8Array(await crypto.subtle.exportKey('raw', key)));

const withDeadline = (task, timeout) => {
  let timer = null;
  const expired = new Promise((resolve, reject) => {
    timer = setTimeout(reject, timeout, coded('peer/timeout'));
  });
  return Promise.race([task, expired]).finally(() => clearTimeout(timer));
};

const createPeerVerifier = (options) => {
  const { deviceId, remote, role, check } = options;
  const { timeout = VERIFY_MS, report = () => {} } = options;
  const responder = role === 'initiator' ? remote : deviceId;
  let epoch = 0;
  let accepted = null;

  const judge = async (peer) => {
    if (remote === deviceId) fail('peer/self');
    if (peer.role !== PEER_ROLES[role]) fail('peer/role');
    if (peer.audience !== `rtc:${responder}`) fail('auth/audience');
    if (!isBinding(peer.binding)) fail('peer/binding');
    if (peer.algorithm !== ALGORITHM) fail('peer/key');
    const key = await rawKeyOf(peer.key);
    const principal = await check(peer, key);
    return { principal, fingerprint: peer.fingerprint };
  };

  const verify = async (peer) => {
    const current = epoch;
    accepted = null;
    try {
      const found = await withDeadline(judge(peer), timeout);
      if (current !== epoch) return false;
      accepted = found;
      return true;
    } catch (error) {
      if (current === epoch) report(error);
      return false;
    }
  };

  const take = (endpoint) => {
    const found = accepted;
    accepted = null;
    if (found === null || endpoint?.state !== 'established') return null;
    const { peer, id } = endpoint;
    if (peer?.verified !== true) return null;
    if (peer.fingerprint !== found.fingerprint) return null;
    if (typeof id !== 'string' || id === '') return null;
    return Object.freeze({ ...found.principal, sessionId: id });
  };

  const reset = () => {
    epoch++;
    accepted = null;
  };

  return { verify, take, reset };
};

export { SIGN_LABELS, HASH_BYTES, VERIFY_MS, ALGORITHM };
export { isHandshakeInput, createPeerVerifier };
