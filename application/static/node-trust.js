import { digest, importKey, verify } from './globalstorage.js';
import { findProductRecord, productData, productId } from './storage-schema.js';
import { originOf } from './known-signaling.js';

const ENTITY = 'selected-uplink';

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
  const valid = await verify(
    key,
    'xxii:node:descriptor:1',
    proof,
    reply.signature,
  );
  if (!valid) {
    throw new Error('Invalid signature on the node descriptor');
  }
  const fingerprint = await digest('xxii:node:key:1', publicKey);
  const scope = 'local:uplink:' + userId;
  const externalId = 'node-key:' + endpoint;
  const id = await productId(ENTITY, scope, externalId);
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

export { verifyNodeIdentity };
