import { Metacom } from './metacom.js';
import { originOf } from './known-signaling.js';
import { createUpstreamAuth } from './upstream-auth.js';

const ENTITY = 'selected-uplink';
const ROOT = self.location.origin;

const selectionOf = (owner) => ({
  id: `uplink:${owner.userId}`,
  scope: `local:uplink:${owner.userId}`,
});

const sameOwner = (left, right) =>
  left?.deviceId === right?.deviceId && left?.userId === right?.userId;

const createSelectedUpstream = (options) => {
  const { replica, proxy, identity, install, report, onDesired } = options;
  const { onAuthenticated } = options;
  let state = { endpoint: ROOT, parent: null, status: 'local' };
  let pending = null;

  const notify = (next) => {
    state = next;
    onDesired(next.endpoint);
    proxy.broadcast('uplink/changed', next);
    return next;
  };

  const selected = async (owner) => {
    const { id, scope } = selectionOf(owner);
    const record = await replica.read(id);
    if (!record) return null;
    if (record.entity !== ENTITY || record.scope !== scope) {
      throw new Error('Selected node does not belong to this account');
    }
    return record;
  };

  const verify = async (endpoint, owner) => {
    const auth = createUpstreamAuth({ identity, origin: endpoint, report });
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
      let parent = null;
      if (endpoint !== ROOT) {
        await client.load('nodeinfo');
        const announced = await client.api.nodeinfo.describe();
        if (originOf(announced.endpoint) !== endpoint) {
          throw new Error('The node reported a different endpoint');
        }
        if (announced.parent !== null) parent = originOf(announced.parent);
        if (parent === endpoint) {
          throw new Error('The node reported a parent loop');
        }
      } else {
        try {
          await client.load('nodeinfo');
          const announced = await client.api.nodeinfo.describe();
          if (
            originOf(announced.endpoint) === endpoint &&
            announced.parent !== null
          ) {
            parent = originOf(announced.parent);
          }
        } catch {
          // The app's origin is already the authenticated bootstrap node.
        }
      }
      return { client, auth, endpoint, parent };
    } catch (error) {
      client.close();
      throw error;
    }
  };

  const activate = async (endpoint, owner, remember) => {
    const current = state;
    const candidate = await verify(endpoint, owner);
    try {
      const latest = await identity.api.identity();
      if (!sameOwner(latest, owner)) {
        throw new Error('The local account changed');
      }
      if (remember) {
        const existing = await selected(owner);
        const { id, scope } = selectionOf(owner);
        await replica.assign(
          ENTITY,
          id,
          { endpoint, parent: candidate.parent },
          {
            scope,
            sync: false,
            expectedRevision: existing?.revision ?? null,
          },
        );
      }
      if (!sameOwner(await identity.api.identity(), owner)) {
        throw new Error('The local account changed');
      }
      await install(candidate);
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

  const change = ({ endpoint, approved } = {}) =>
    serial(async () => {
      if (approved !== true) throw new Error('Confirm the node switch first');
      const owner = await identity.api.identity();
      if (!owner) throw new Error('A local account is required');
      const origin = originOf(endpoint);
      return activate(origin, owner, true);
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

  proxy.register('uplink', { state: async () => state, switch: change });
  return { restore, state: () => state };
};

export { createSelectedUpstream };
