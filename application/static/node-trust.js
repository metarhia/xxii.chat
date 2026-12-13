import { digest, exportKey, importKey, verify } from './globalstorage.js';
import { findProductRecord, productData, productId } from './storage-schema.js';
import { originOf } from './known-signaling.js';

const ENTITY = 'selected-uplink';

const KEY_DOMAIN = 'xxii:node:key:1';

const toHex = (bytes) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

const spkiFingerprint = async (key) => {
  const spki = await crypto.subtle.exportKey('spki', key);
  const hash = await crypto.subtle.digest('SHA-256', spki);
  return `sha-256:${toHex(new Uint8Array(hash))}`;
};

const scopeOf = (userId) => `local:uplink:${userId}`;

const pinOf = (storage, endpoint, userId, signal) => {
  const policy = { entity: ENTITY, scope: scopeOf(userId), sync: 'local' };
  return findProductRecord(storage, `node-key:${endpoint}`, {
    ...policy,
    signal,
  });
};

const hasPin = async (storage, endpoint, userId, signal) =>
  Boolean((await pinOf(storage, endpoint, userId, signal))?.data.fingerprint);

const isApproved = (review, approval) =>
  Boolean(approval) &&
  Object.keys(review).every((name) => approval[name] === review[name]);

const checkNodeKey = async (options) => {
  const { storage, identity, endpoint, peer, approval, signal } = options;
  const owner = await identity.api.identity();
  if (!owner) return { accept: true, pinned: '', userId: '' };
  const { userId, deviceId } = owner;
  const record = await pinOf(storage, endpoint, userId, signal);
  const previous = record?.data.fingerprint;
  if (!previous) return { accept: true, pinned: '', userId };
  const pem = await exportKey(peer.key, 'pem');
  const fingerprint = await digest(KEY_DOMAIN, pem);
  const pinned = peer.fingerprint;
  if (previous === fingerprint) return { accept: true, pinned, userId };
  const review = { endpoint, previous, fingerprint, userId, deviceId };
  if (isApproved(review, approval)) {
    return { accept: true, pinned: '', userId };
  }
  options.onReview(review);
  return { accept: false, pinned: '', userId };
};

const verifyNodeIdentity = async (options) => {
  const { storage, identity, client, endpoint, principal, signal } = options;
  const { sessionId, userId, deviceId } = principal;
  const nonce = crypto.randomUUID();
  await client.load('nodeinfo');
  const reply = await client.api.nodeinfo.describe({ endpoint, nonce });
  const { replica, publicKey, parent } = reply;
  const proof = { endpoint, parent, replica, nonce, sessionId };
  if (
    reply.endpoint !== endpoint ||
    reply.sessionId !== sessionId ||
    reply.nonce !== nonce ||
    typeof publicKey !== 'string' ||
    publicKey.length > 4096 ||
    typeof replica !== 'string' ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(replica) ||
    (parent !== null && (originOf(parent) !== parent || parent === endpoint))
  ) {
    throw new Error('Invalid authenticated node descriptor');
  }
  const key = await importKey(publicKey, 'sign', 'public');
  const session = client.protection?.endpoint?.peer?.fingerprint;
  const actual = await spkiFingerprint(key);
  if (!session || actual !== session) {
    throw Object.assign(new Error('The node key is not the session key'), {
      code: 'node/key-mismatch',
    });
  }
  const valid = await verify(
    key,
    'xxii:node:descriptor:1',
    proof,
    reply.signature,
  );
  if (!valid) {
    throw new Error('Invalid signature on the node descriptor');
  }
  const fingerprint = await digest(KEY_DOMAIN, publicKey);
  const scope = scopeOf(userId);
  const externalId = `node-key:${endpoint}`;
  const id = productId(ENTITY, scope, externalId);
  const policy = { entity: ENTITY, scope, sync: 'local', signal };
  const record = await findProductRecord(storage, externalId, policy);
  const previous = record?.data.fingerprint;
  const review = { endpoint, previous, fingerprint, userId, deviceId };
  if (previous && previous !== fingerprint) {
    const approved = options.approval;
    if (
      !approved ||
      Object.keys(review).some((name) => approved[name] !== review[name])
    ) {
      options.onReview(review);
      throw Object.assign(new Error('The selected node identity changed'), {
        code: 'node/identity-changed',
      });
    }
    const membership = await identity.useMembership((store) => store.status());
    if (!membership.mutable || membership.state.admin !== deviceId) {
      throw new Error('The managing device must approve the replacement node');
    }
  }
  const owner = await identity.api.identity();
  signal.throwIfAborted();
  if (owner?.userId !== userId || owner.deviceId !== deviceId) {
    throw new Error('The local account changed');
  }
  if (previous !== fingerprint) {
    const prior = record?.data.prior ?? [];
    const data = productData(ENTITY, externalId, {
      fingerprint,
      prior: previous ? [...prior, previous] : prior,
    });
    const saved = await storage.set(id, data, {
      ...policy,
      revision: record?.revision ?? null,
    });
    if (!saved) {
      const latest = await findProductRecord(storage, externalId, policy);
      if (latest?.data.fingerprint !== fingerprint) {
        throw new Error('The node trust record changed');
      }
      signal.throwIfAborted();
    }
  }
  return { fingerprint, replica, parent };
};

export { checkNodeKey, hasPin, verifyNodeIdentity };
