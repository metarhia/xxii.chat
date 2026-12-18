import { fail, b64u, unb64u, canonical } from './canonical.js';
import { hasExactKeys, isPlainObject, isCount } from './canonical.js';
import { readDescriptor } from './identity-records.js';
import { isEventId, isUserId } from './ids.js';
import { RESPONSE_MAX_BYTES, checkMember, signedInOf } from './auth.js';
import { ALGORITHM } from './peer-session.js';

const VERSION = 2;
const CREDENTIAL_MAX_BYTES = RESPONSE_MAX_BYTES;
const CREDENTIAL_KEYS = ['v', 'descriptor', 'userId', 'seq', 'head', 'scope'];
const SCOPE_MAX = 256;

const isScope = (scope) =>
  typeof scope === 'string' && scope !== '' && scope.length <= SCOPE_MAX;

const createCredential = ({ descriptor, state, scope }) => {
  if (!isScope(scope)) fail('peer/scope');
  const { userId, seq, head } = state;
  const credential = { v: VERSION, descriptor, userId, seq, head, scope };
  canonical(credential, CREDENTIAL_MAX_BYTES);
  return credential;
};

const readCredential = (value) => {
  if (!isPlainObject(value)) fail('peer/credential');
  canonical(value, CREDENTIAL_MAX_BYTES);
  if (!hasExactKeys(value, CREDENTIAL_KEYS)) fail('peer/credential');
  const { v, descriptor, userId, seq, head, scope } = value;
  if (v !== VERSION) fail('peer/credential');
  if (!isPlainObject(descriptor)) fail('auth/descriptor');
  if (!isUserId(userId)) fail('auth/user');
  if (!isCount(seq) || seq < 1) fail('auth/position');
  if (!isEventId(head)) fail('auth/head');
  if (!isScope(scope)) fail('peer/scope');
  return value;
};

const handshakeIdentity = (source, scope) => async () => {
  const credential = await source.credential({ scope });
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

const checkState = (state, credential) => {
  const { userId, seq, head } = credential;
  if (state?.userId !== userId) fail('peer/user');
  if (state.seq < seq) fail('account/behind');
  if (state.seq === seq && state.head !== head) fail('account/fork');
};

const deviceCheck =
  ({ remote, scope, accounts, admits }) =>
  async (peer, key) => {
    const credential = readCredential(peer.credential);
    if (credential.scope !== scope) fail('peer/scope');
    const descriptor = await readDescriptor(credential.descriptor);
    if (descriptor.deviceId !== remote) fail('peer/device');
    if (key !== descriptor.record.sign) fail('peer/key');
    const { userId, seq, head } = credential;
    const allowed = await admits(userId);
    if (!allowed) fail('peer/scope');
    const state = await accounts({ userId, head, seq });
    checkState(state, credential);
    const record = { userId, deviceId: remote };
    const device = checkMember(state, record, descriptor);
    if (device.kind !== 'full') fail('peer/kind');
    return { ...signedInOf(record, '', state, device), scope };
  };

export { CREDENTIAL_MAX_BYTES, createCredential, readCredential };
export { handshakeIdentity, deviceCheck };
