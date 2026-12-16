import {
  coded,
  fail,
  b64u,
  unb64u,
  utf8,
  canonical,
  hasExactKeys,
  isPlainObject,
  isCount,
} from './canonical.js';
import { readDescriptor, readGenesis } from './identity-records.js';
import { isEventId } from './ids.js';
import {
  RESPONSE_MAX_BYTES,
  proveMembership,
  checkProof,
  learnProof,
  checkPosition,
  checkActive,
  principalOf,
} from './auth.js';

const VERSION = 1;
const CREDENTIAL_MAX_BYTES = RESPONSE_MAX_BYTES;
const CREDENTIAL_KEYS = ['v', 'descriptor', 'head', 'gen', 'seq', 'proof'];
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

const createCredential = async (options) => {
  const { store, deviceId, descriptor, genesis } = options;
  const proved = await proveMembership({
    store,
    deviceId,
    genesis,
    anchored: true,
  });
  const { head, gen, seq, proof } = proved;
  const credential = { v: VERSION, descriptor, head, gen, seq, proof };
  canonical(credential, CREDENTIAL_MAX_BYTES);
  return credential;
};

const readCredential = (value) => {
  if (!isPlainObject(value)) fail('peer/credential');
  canonical(value, CREDENTIAL_MAX_BYTES);
  if (!hasExactKeys(value, CREDENTIAL_KEYS)) fail('peer/credential');
  const { v, descriptor, head, gen, seq, proof } = value;
  if (v !== VERSION) fail('peer/credential');
  if (!isPlainObject(descriptor)) fail('auth/descriptor');
  if (!isEventId(head)) fail('auth/head');
  if (!isCount(gen) || !isCount(seq)) fail('auth/position');
  checkProof(proof);
  return value;
};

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

const handshakeIdentity = (source) => async () => {
  const credential = await source.credential();
  const raw = unb64u(credential.descriptor.sign, 32);
  const usages = ['verify'];
  const publicKey = await crypto.subtle.importKey(
    'raw',
    raw,
    ALGORITHM,
    true,
    usages,
  );
  const sign = async (data) => {
    const given = await source.sign({ data: b64u(data) });
    return unb64u(given.signature, 64);
  };
  return { publicKey, sign, credential };
};

const createPeerVerifier = (options) => {
  const { deviceId, remote, role, cache, expected } = options;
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
    const credential = readCredential(peer.credential);
    const descriptor = await readDescriptor(credential.descriptor);
    if (descriptor.deviceId !== remote) fail('peer/device');
    const key = await rawKeyOf(peer.key);
    if (key !== descriptor.record.sign) fail('peer/key');
    const { head, gen, seq, proof } = credential;
    const { userId } = await readGenesis(proof.genesis);
    const position = { head, gen, seq, proof, role: 'peer' };
    const record = { userId, deviceId: remote, ...position };
    const { store } = await learnProof(cache, record, true);
    const inspection = await store.inspect(head);
    checkPosition(inspection, record);
    const entry = checkActive(inspection, record, descriptor);
    const principal = principalOf(record, '', inspection, entry);
    const expect = await expected();
    if (expect.deviceId !== undefined && expect.deviceId !== remote) {
      fail('peer/device');
    }
    if (expect.userId !== undefined && expect.userId !== userId) {
      fail('peer/user');
    }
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

export {
  VERSION,
  CREDENTIAL_MAX_BYTES,
  SIGN_LABELS,
  HASH_BYTES,
  VERIFY_MS,
  isHandshakeInput,
  createCredential,
  readCredential,
  handshakeIdentity,
  createPeerVerifier,
};
