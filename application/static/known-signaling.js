import { Metacom } from './metacom.js';
import { isDeviceId, randomId } from './ids.js';
import { pairFor } from './pair.js';
import { CALL_ACTIONS, CALL_EVENTS } from './known-call.js';
import { createUpstreamAuth } from './upstream-auth.js';
import { checkNodeKey, hasPin } from './node-trust.js';

const LIMIT = 4;
const TTL = 45_000;

const originOf = (endpoint) => {
  if (typeof endpoint !== 'string' || endpoint.length > 256) {
    throw new TypeError('Invalid signaling endpoint');
  }
  const url = new URL(endpoint);
  const local =
    url.hostname === 'localhost' ||
    url.hostname === '127.0.0.1' ||
    url.hostname === '[::1]';
  const secure =
    url.protocol === 'https:' || (local && url.protocol === 'http:');
  if (
    !secure ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/'
  ) {
    throw new Error('Use the HTTPS origin of the known node');
  }
  return url.origin;
};

const createKnownSignaling = (options) => {
  const { proxy, identity, authorize, prepare, report, node } = options;
  const { storage } = options;
  const active = new Map();
  const calls = new Map();
  let generation = 0;

  const remove = (session) => {
    if (active.get(session.device) !== session) return;
    active.delete(session.device);
    if (session.call) calls.delete(session.call.token);
    clearTimeout(session.timer);
    session.client.close();
  };

  const valid = async ({ device, userId, local }) => {
    const current = await identity.api.identity();
    if (current?.deviceId !== local) return false;
    const approved = await authorize(device);
    return approved === userId;
  };

  const accept = async (session, message) => {
    if (
      active.get(session.device) !== session ||
      message?.source !== session.device ||
      message.target !== session.local
    ) {
      return;
    }
    const current = await valid(session);
    if (!current || active.get(session.device) !== session) {
      return;
    }
    proxy.broadcast('peersignal/message', message);
  };

  const owns = async (local, seen) => {
    if (seen !== generation) return false;
    const owner = await identity.api.identity();
    return owner?.userId === local.userId && owner.deviceId === local.deviceId;
  };

  const judge = async (endpoint, peer, local, seen) => {
    const owned = await owns(local, seen);
    if (!owned) return false;
    const checked = { storage, identity, endpoint, peer, approval: null };
    const { accept } = await checkNodeKey({ ...checked, onReview() {} });
    return accept;
  };

  const open = async ({ endpoint, device } = {}) => {
    if (!isDeviceId(device)) throw new TypeError('Invalid signaling device');
    const seen = generation;
    const local = await identity.api.identity();
    const userId = await authorize(device);
    if (!local || !userId || local.deviceId === device) {
      throw new Error('The device is not authorized for private signaling');
    }
    const origin = originOf(endpoint);
    if (origin === node() || (active.size >= LIMIT && !active.has(device))) {
      throw new Error('Known-node signaling is unavailable');
    }
    const previous = active.get(device);
    if (previous?.origin === origin && previous.client.active) {
      if (await valid(previous)) return { userId, deviceId: device };
    }
    if (previous?.call) {
      throw new Error('A private call is already using this device');
    }
    if (previous) remove(previous);
    const url = origin.replace(/^http/, 'ws');
    const pinned = await hasPin(storage, origin, local.userId);
    const verify = pinned
      ? (peer) => judge(origin, peer, local, seen)
      : () => owns(local, seen);
    const owned = await owns(local, seen);
    if (!owned) throw new Error('The account changed during signaling');
    const protection = { session: 'required', verify };
    const client = Metacom.create(url, { callTimeout: 8000, protection });
    const auth = createUpstreamAuth({ identity, origin, report });
    const session = {
      client,
      origin,
      device,
      userId,
      local: local.deviceId,
      timer: null,
    };
    active.set(device, session);
    session.timer = setTimeout(() => remove(session), TTL);
    client.on('error', report);
    client.on('close', () => remove(session));
    try {
      await client.open();
      const stillOwned = await owns(local, seen);
      if (!stillOwned) throw new Error('The account changed during signaling');
      const result = await auth.restore(client, local.userId);
      if (
        result.state !== 'authenticated' ||
        result.deviceId !== session.local ||
        result.userId !== local.userId
      ) {
        throw new Error('The known node did not authenticate this device');
      }
      if (userId !== local.userId) {
        const established = await prepare(userId, client);
        if (!established) {
          throw new Error('The known node could not verify this conversation');
        }
      }
      await client.load('signal');
      const current = await valid(session);
      if (
        !client.api.signal?.private ||
        !current ||
        active.get(device) !== session
      ) {
        throw new Error('The known node does not offer private signaling');
      }
      client.api.signal.on('privateMessage', (message) => {
        accept(session, message).catch(report);
      });
      return { userId, deviceId: device };
    } catch (error) {
      remove(session);
      throw error;
    }
  };

  const send = async ({ message } = {}) => {
    const session = active.get(message?.target);
    if (
      !session ||
      !session.client.active ||
      message.source !== session.local
    ) {
      return false;
    }
    const current = await valid(session);
    if (!current || active.get(session.device) !== session) {
      return false;
    }
    return session.client.api.signal.private({ message });
  };

  const close = ({ device }) => {
    const session = active.get(device);
    if (session) remove(session);
    return true;
  };

  const keepCall = (session) => {
    clearTimeout(session.timer);
    session.timer = setTimeout(() => remove(session), TTL);
  };

  const openCall = async ({ endpoint, device, chat } = {}) => {
    const { userId } = await open({ endpoint, device });
    const user = await identity.api.identity();
    const session = active.get(device);
    if (
      !user ||
      !session ||
      userId === user.userId ||
      pairFor(user.userId, userId) !== chat
    ) {
      throw new Error('This direct call is not authorized');
    }
    if (session.call) throw new Error('This private call route is in use');
    await session.client.load('call');
    const current = await valid(session);
    if (!current || active.get(device) !== session || session.call) {
      throw new Error('The private call route changed');
    }
    const token = randomId();
    const call = { token, chat, id: '', endpoint: '', session };
    session.call = call;
    calls.set(token, call);
    keepCall(session);
    for (const name of CALL_EVENTS) {
      session.client.api.call.on(name, (value) => {
        if (!call.id || value?.call !== call.id || calls.get(token) !== call) {
          return;
        }
        proxy.broadcast('peersignal/callEvent', { token, name, value });
      });
    }
    return { token };
  };

  const invokeCall = async ({ token, method, args } = {}) => {
    const route = calls.get(token);
    if (!route || !CALL_ACTIONS.includes(method)) {
      throw new Error('Private call route is unavailable');
    }
    const { session, chat } = route;
    const current = await valid(session);
    if (!current || calls.get(token) !== route) {
      throw new Error('Private call access changed');
    }
    keepCall(session);
    const api = session.client.api.call;
    if (method === 'active') {
      const entries = await api.active();
      const list = entries.filter((entry) => entry.chat === chat);
      route.id ||= list[0]?.call ?? '';
      return list;
    }
    if (method === 'start') {
      if (
        args?.chat !== chat ||
        !args.endpoint?.startsWith(`${session.local}:`)
      ) {
        throw new Error('Invalid private call endpoint');
      }
      route.endpoint = args.endpoint;
      const result = await api.start(args);
      route.id = result.state?.call ?? '';
      return result;
    }
    if (
      !route.id ||
      args?.call !== route.id ||
      (args.endpoint !== undefined && args.endpoint !== route.endpoint) ||
      (method === 'signal' && args.from !== route.endpoint)
    ) {
      throw new Error('Invalid private call');
    }
    return api[method](args);
  };

  const closeCall = ({ token }) => {
    const route = calls.get(token);
    if (route) remove(route.session);
    return true;
  };

  const stop = () => {
    generation++;
    for (const session of active.values()) remove(session);
  };

  proxy.register('peersignal', {
    open,
    send,
    close,
    verify: async ({ device }) => authorize(device),
    openCall,
    call: invokeCall,
    closeCall,
  });
  return { stop };
};

export { createKnownSignaling, originOf };
