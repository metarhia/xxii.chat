import { digest, exportKey, importKey, verify } from './globalstorage.js';
import { findProductRecord, productData, productId } from './storage-schema.js';
import { sha256Hex } from './hash.js';
import { fail } from './canonical.js';
import { isReplica, originOf, sameHome } from './node-home.js';

const ENTITY = 'selected-uplink';

const KEY_DOMAIN = 'xxii:node:key:1';

const spkiFingerprint = async (key) => {
  const spki = await crypto.subtle.exportKey('spki', key);
  return `sha-256:${await sha256Hex(spki)}`;
};

const scopeOf = (userId) => `local:uplink:${userId}`;

const pinOf = (storage, endpoint, userId, signal) => {
  const policy = { entity: ENTITY, scope: scopeOf(userId), sync: 'local' };
  return findProductRecord(storage, `node-key:${endpoint}`, {
    ...policy,
    signal,
  });
};

// The storage the pinned node signed last: the copies of its lists are
// kept under it, also offline
const pinnedName = async (storage, endpoint, userId) =>
  (await pinOf(storage, endpoint, userId))?.data.replica ?? '';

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

const matchesNodeKey = async (peer, home) => {
  const pem = await exportKey(peer.key, 'pem');
  const fingerprint = await digest(KEY_DOMAIN, pem);
  return fingerprint === home.fingerprint;
};

const verifyDescriptor = async (client, reply, endpoint, nonce, sessionId) => {
  const { replica, publicKey } = reply;
  const proof = { endpoint, replica, nonce, sessionId };
  if (
    reply.endpoint !== endpoint ||
    reply.sessionId !== sessionId ||
    reply.nonce !== nonce ||
    typeof publicKey !== 'string' ||
    publicKey.length > 4096 ||
    !isReplica(replica)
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
  if (reply.fingerprint !== undefined && reply.fingerprint !== fingerprint) {
    fail('node/key-mismatch');
  }
  return { fingerprint, replica };
};

const verifyGuestNode = async (options) => {
  const { client, reply, home, nonce, sessionId } = options;
  const { endpoint } = home;
  try {
    const node = await verifyDescriptor(
      client,
      reply,
      endpoint,
      nonce,
      sessionId,
    );
    if (sameHome({ endpoint, ...node }, home)) return;
  } catch {
    fail('node/key-mismatch');
  }
  fail('node/key-mismatch');
};

const pinnedHome = async (storage, endpoint, userId) => {
  const saved = await pinOf(storage, endpoint, userId);
  if (!saved) return null;
  const { replica, fingerprint } = saved.data;
  return { endpoint, replica, fingerprint };
};

const verifyNodeIdentity = async (options) => {
  const { storage, identity, client, endpoint, principal, signal } = options;
  const { sessionId, userId, deviceId } = principal;
  const nonce = crypto.randomUUID();
  await client.load('nodeinfo');
  const reply = await client.api.nodeinfo.describe({ endpoint, nonce });
  const { fingerprint, replica } = await verifyDescriptor(
    client,
    reply,
    endpoint,
    nonce,
    sessionId,
  );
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
    const state = await identity.useAccount((store) => store.state());
    if (state.admin !== deviceId) {
      throw new Error('The managing device must approve the replacement node');
    }
  }
  const owner = await identity.api.identity();
  signal.throwIfAborted();
  if (owner?.userId !== userId || owner.deviceId !== deviceId) {
    throw new Error('The local account changed');
  }
  const isNamed = record?.data.replica === replica;
  if (previous !== fingerprint || !isNamed) {
    const prior = record?.data.prior ?? [];
    const isReplaced = previous && previous !== fingerprint;
    const data = productData(ENTITY, externalId, {
      fingerprint,
      replica,
      prior: isReplaced ? [...prior, previous] : prior,
    });
    const saved = await storage.set(id, data, {
      ...policy,
      revision: record?.revision ?? null,
    });
    if (!saved) {
      const latest = await findProductRecord(storage, externalId, policy);
      const isSame =
        latest?.data.fingerprint === fingerprint &&
        latest.data.replica === replica;
      if (!isSame) {
        throw new Error('The node trust record changed');
      }
      signal.throwIfAborted();
    }
  }
  return { fingerprint, replica };
};

export { originOf, checkNodeKey, pinnedName, verifyNodeIdentity };
export { matchesNodeKey, verifyGuestNode, pinnedHome };
