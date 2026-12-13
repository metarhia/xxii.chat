import { Metacom } from './metacom.js';
import { originOf } from './known-signaling.js';
import { createUpstreamAuth } from './upstream-auth.js';
import { verifyNodeIdentity } from './node-trust.js';
import { findProductRecord, productData, productId } from './storage-schema.js';
import { sameStale } from './stale-notice.js';

const ENTITY = 'selected-uplink';
const ROOT = self.location.origin;

const selectionOf = (owner) => ({
  id: `uplink:${owner.userId}`,
  scope: `local:uplink:${owner.userId}`,
});

const sameOwner = (left, right) =>
  left?.deviceId === right?.deviceId && left?.userId === right?.userId;

const createSelectedUpstream = (options) => {
  const { storage, proxy, identity, install, report, onDesired } = options;
  const { onAuthenticated } = options;
  let state = { endpoint: ROOT, parent: null, status: 'local' };
  let pending = null;
  let review = null;
  let stale = null;
  const snapshot = () => ({ ...state, review });
  const publish = () => proxy.broadcast('uplink/changed', snapshot());
  const verifyNode = async (client, endpoint, principal, signal, approval) => {
    const node = await verifyNodeIdentity({
      storage,
      identity,
      client,
      endpoint,
      principal,
      signal,
      approval,
      onReview(candidate) {
        review = candidate;
        publish();
      },
    });
    if (review?.endpoint === endpoint && review.userId === principal.userId) {
      review = null;
      publish();
    }
    return node;
  };

  const notify = (next) => {
    state = next;
    onDesired(next.endpoint);
    publish();
    return next;
  };

  const selected = async (owner) => {
    const { id, scope } = selectionOf(owner);
    const record = await findProductRecord(storage, id, {
      entity: ENTITY,
      scope,
    });
    if (!record) return null;
    if (record.entity !== ENTITY || record.scope !== scope) {
      throw new Error('Selected node does not belong to this account');
    }
    return record;
  };

  const verify = async (endpoint, owner, approval) => {
    // Approval is consumed by this connection's initial authentication.
    let first = approval;
    const verifyCandidate = (client, origin, principal, signal) => {
      const approved = first;
      first = null;
      return verifyNode(client, origin, principal, signal, approved);
    };
    const auth = createUpstreamAuth({
      identity,
      origin: endpoint,
      report,
      verifyNode: verifyCandidate,
    });
    const firstLogin = Promise.withResolvers();
    const client = Metacom.create(endpoint.replace(/^http/, 'ws'), {
      restore: async (server) => {
        const login = auth.restore(server);
        firstLogin.resolve(login);
        const session = await login;
        if (session.state === 'authenticated') {
          onAuthenticated(server, auth, session);
        }
        return session;
      },
      callTimeout: 8000,
    });
    client.on('error', report);
    try {
      await client.open();
      const session = await firstLogin.promise;
      if (session.state !== 'authenticated' || !sameOwner(session, owner)) {
        throw new Error('The node declined this account');
      }
      const { parent } = session.node;
      return { client, auth, endpoint, parent };
    } catch (error) {
      client.close();
      throw error;
    }
  };

  const activate = async (endpoint, owner, remember, approval) => {
    const current = state;
    const candidate = await verify(endpoint, owner, approval);
    try {
      const latest = await identity.api.identity();
      if (!sameOwner(latest, owner)) {
        throw new Error('The local account changed');
      }
      if (remember) {
        const existing = await selected(owner);
        const { id: target, scope } = selectionOf(owner);
        const id = productId(ENTITY, scope, target);
        const data = productData(ENTITY, target, {
          endpoint,
          parent: candidate.parent,
        });
        const options = {
          entity: ENTITY,
          scope,
          sync: 'local',
          revision: existing?.revision,
        };
        const changed = existing
          ? await storage.set(id, data, options)
          : await storage.insert(data, { ...options, id });
        if (changed === false) throw new Error('Selected node changed');
      }
      if (!sameOwner(await identity.api.identity(), owner)) {
        throw new Error('The local account changed');
      }
      await install(candidate);
      review = null;
      return notify({ endpoint, parent: candidate.parent, status: 'ready' });
    } catch (error) {
      if (proxy.server !== candidate.client) candidate.client.close();
      notify(current);
      throw error;
    }
  };

  const serial = (operation) => {
    if (pending) throw new Error('A node selection is in progress');
    pending = Promise.resolve()
      .then(operation)
      .finally(() => {
        pending = null;
      });
    return pending;
  };

  const change = ({ endpoint, approved, fingerprint } = {}) =>
    serial(async () => {
      if (approved !== true) throw new Error('Confirm the node switch first');
      const owner = await identity.api.identity();
      if (!owner) throw new Error('A local account is required');
      const origin = originOf(endpoint);
      const approval =
        review?.endpoint === origin && fingerprint === review.fingerprint
          ? review
          : null;
      return activate(origin, owner, true, approval);
    });

  const restore = () =>
    serial(async () => {
      const owner = await identity.api.identity();
      if (!owner) return state;
      const record = await selected(owner);
      const endpoint = record ? originOf(record.data.endpoint) : ROOT;
      if (endpoint === ROOT && state.endpoint === ROOT) return state;
      const parent = record?.data?.parent ?? null;
      notify({ endpoint, parent, status: 'connecting' });
      try {
        return await activate(endpoint, owner, false);
      } catch (error) {
        report(error);
        return notify({ endpoint, parent, status: 'offline' });
      }
    });

  const syncState = (result) => {
    if (result.status === 'suspended' && state.reason !== result.reason) {
      state = { ...state, status: 'suspended', reason: result.reason };
      publish();
    } else if (result.status === 'active' && state.status === 'suspended') {
      state = { ...state, status: 'ready', reason: '' };
      publish();
    }
  };
  const markStale = (next) => {
    if (sameStale(stale, next)) return;
    stale = next;
    publish();
  };
  proxy.register('uplink', { state: async () => snapshot(), switch: change });
  return { restore, state: snapshot, verifyNode, syncState };
};

export { createSelectedUpstream };
