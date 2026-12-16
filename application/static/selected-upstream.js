import { Metacom } from './metacom.js';
import { originOf } from './known-signaling.js';
import { createUpstreamAuth } from './upstream-auth.js';
import { checkNodeKey, verifyNodeIdentity } from './node-trust.js';
import { findProductRecord, productData, productId } from './storage-schema.js';
import { sameStale } from './stale-notice.js';

const ENTITY = 'selected-uplink';
const ROOT = self.location.origin;
const MAX_MATCHED = 8;

const selectionOf = (owner) => ({
  id: `uplink:${owner.userId}`,
  scope: `local:uplink:${owner.userId}`,
});

const sameOwner = (left, right) =>
  left?.deviceId === right?.deviceId && left?.userId === right?.userId;

const createSelectedUpstream = (options) => {
  const { storage, proxy, identity, install, report, onDesired } = options;
  const { onAuthenticated, open = null, release = null } = options;
  const matched = new Map();
  const judged = new Set();
  let state = { endpoint: ROOT, parent: null, status: 'local' };
  let pending = null;
  let review = null;
  let stale = null;
  let account = '';
  let activated = false;
  let generation = 0;
  const candidates = new Set();
  const keyOf = (userId, endpoint) => `${userId}\n${endpoint}`;
  const snapshot = () => {
    const pinned = matched.get(keyOf(account, state.endpoint)) ?? '';
    return { ...state, review, stale, pinned };
  };
  const publish = () => proxy.broadcast('uplink/changed', snapshot());
  const printOf = (client) => client?.protection?.endpoint?.peer?.fingerprint;
  const judgmentOf = (userId, endpoint, print) =>
    `${userId}\n${endpoint}\n${print}`;
  const isJudged = (owner, client, endpoint) => {
    const print = printOf(client);
    if (!owner || typeof print !== 'string') return false;
    return judged.has(judgmentOf(owner.userId, endpoint, print));
  };
  const checkNode = async (peer, endpoint, approval = null) => {
    const seen = generation;
    const onReview = (candidate) => {
      if (seen === generation) review = candidate;
    };
    const checked = { storage, identity, endpoint, peer, approval, onReview };
    const { accept, pinned, userId } = await checkNodeKey(checked);
    if (seen !== generation) return false;
    if (accept && userId) {
      const judgment = judgmentOf(userId, endpoint, peer.fingerprint);
      judged.delete(judgment);
      judged.add(judgment);
      if (judged.size > MAX_MATCHED) judged.delete(judged.keys().next().value);
    }
    const key = keyOf(userId, endpoint);
    account = userId;
    matched.delete(key);
    if (pinned) matched.set(key, pinned);
    if (matched.size > MAX_MATCHED) matched.delete(matched.keys().next().value);
    if (pinned && review?.endpoint === endpoint) review = null;
    publish();
    return accept;
  };
  const verifyNode = async (client, endpoint, principal, signal, approval) => {
    const seen = generation;
    const node = await verifyNodeIdentity({
      storage,
      identity,
      client,
      endpoint,
      principal,
      signal,
      approval,
      onReview(candidate) {
        matched.delete(keyOf(candidate.userId, candidate.endpoint));
        if (seen !== generation) return;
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

  const signIn = async (auth, client, endpoint) => {
    const owner = await identity.api.identity();
    if (!isJudged(owner, client, endpoint)) return null;
    return auth.restore(client, owner.userId);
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
        const login = signIn(auth, server, endpoint).then((session) => {
          if (session === null) throw new Error('The node was not judged');
          return session;
        });
        firstLogin.resolve(login);
        const session = await login;
        if (session.state === 'authenticated') {
          onAuthenticated(server, auth, session);
        }
        return session;
      },
      callTimeout: 8000,
      protection: {
        session: 'required',
        verify: (peer) => checkNode(peer, endpoint, first),
      },
    });
    client.on('error', report);
    candidates.add(client);
    try {
      await client.open();
      const session = await firstLogin.promise;
      if (session.state !== 'authenticated' || !sameOwner(session, owner)) {
        throw new Error('The node declined this account');
      }
      const { parent } = session.node;
      return { client, auth, endpoint, parent };
    } catch (error) {
      candidates.delete(client);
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
      activated = true;
      review = null;
      return notify({ endpoint, parent: candidate.parent, status: 'ready' });
    } catch (error) {
      if (proxy.server !== candidate.client) candidate.client.close();
      notify(current);
      throw error;
    } finally {
      candidates.delete(candidate.client);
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

  const idle = async () => {
    if (!pending) return;
    await pending.catch(() => {});
    await idle();
  };

  const accountChanged = async () => {
    generation++;
    matched.clear();
    judged.clear();
    account = '';
    review = null;
    activated = false;
    publish();
    for (const client of candidates) client.close();
    if (release) await release();
    await idle();
    await restore();
    if (!activated && open) await open();
  };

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
  const retry = async () => {
    try {
      await open();
      return true;
    } catch (error) {
      report(error);
      return false;
    }
  };
  const methods = { state: async () => snapshot(), switch: change };
  if (open) methods.retry = retry;
  proxy.register('uplink', methods);
  const api = { restore, state: snapshot, verifyNode, checkNode };
  api.signIn = signIn;
  api.accountChanged = accountChanged;
  return { ...api, syncState, markStale };
};

export { createSelectedUpstream };
