import { createContactNodes } from './contact-nodes.js';
import { fail } from './canonical.js';
import { pairOfScope } from './scopes.js';

const METHODS = ['join', 'signal', 'update', 'ping', 'leave', 'end'];
const unavailable = () => fail('guest/unavailable');

const createGuestRoutes = () => {
  let route = () => null;
  let nodes = null;
  const links = new Map();
  const calls = new Map();

  const createNodes = (options) => {
    route = options.route;
    nodes = createContactNodes(options);
    return nodes;
  };

  const hold = (map, id, client, receive) => {
    const entry = { client };
    const close = () => {
      if (map.get(id) !== entry) return;
      map.delete(id);
      clearTimeout(entry.timer);
      client.off('close', entry.leave);
      entry.release();
    };
    entry.leave = () => {
      entry.left = true;
      close();
      if (entry.call) entry.end();
    };
    entry.release = nodes.hold(id, (name, data) => {
      receive(name, data);
      if (name === 'close') close();
    });
    entry.close = close;
    map.set(id, entry);
    client.on('close', entry.leave);
    return entry;
  };

  const linked = (client, devices) => {
    for (const entry of links.values()) {
      if (entry.client !== client || !entry.waiting.size) continue;
      for (const device of devices) entry.waiting.delete(device.deviceId);
      if (!entry.waiting.size) entry.close();
    }
  };

  const api = (service) => {
    const remote = ({ conversation }) => !!route(conversation);
    const signal = async (args, { client }) => {
      const { scope, to, data } = args;
      const id = pairOfScope(scope);
      const current = route(id);
      if (!current || current.pending || scope !== `direct:${id}`) return false;
      let entry = links.get(id);
      if (entry && entry.client !== client) return unavailable();
      const knock = data.kind === 'knock' && to === current.peer;
      if (knock) {
        entry?.close();
        entry = hold(links, id, client, (name, message) => {
          if (
            name !== 'signal/message' ||
            message.scope !== scope ||
            message.userId !== current.peer
          ) {
            return;
          }
          entry.waiting.add(message.from);
          client.emit('direct/signal', message);
        });
        entry.waiting = new Set();
        entry.timer = setTimeout(entry.close, 20000);
        entry.timer.unref?.();
      }
      if (!entry) return unavailable();
      try {
        return await service.call(id, 'signal/send', args);
      } catch (error) {
        if (knock) entry.close();
        throw error;
      }
    };

    const dial = async ({ conversation: id, method, args }, { client }) => {
      const chat = `direct:${id}`;
      const current = route(id);
      if (!current || current.pending) return unavailable();
      const known = calls.get(id);
      if (method !== 'start') {
        if (
          !METHODS.includes(method) ||
          known?.client !== client ||
          !known.call ||
          known.call !== args.call
        ) {
          return unavailable();
        }
        const from = method === 'signal' ? args.from : args.endpoint;
        if (method !== 'end' && from !== known.endpoint) return unavailable();
        return service.call(id, `call/${method}`, args);
      }
      if (known) fail('call/exists');
      if (args.chat !== chat) return unavailable();
      const { endpoint } = args;
      const own = (item) =>
        item.endpoint === endpoint && item.peer === current.userId;
      const matches = (state) =>
        state?.chat === chat &&
        typeof state.call === 'string' &&
        Array.isArray(state.participants) &&
        state.participants.some(own);
      const entry = hold(calls, id, client, (name, data) => {
        if (name === 'signal/message') return;
        if (name === 'close') {
          if (!entry.call) return;
          name = 'call/ended';
          data = { call: entry.call, by: '' };
        }
        if (name === 'call/state') {
          if (!matches(data)) return;
          entry.call ??= data.call;
        }
        if (!entry.call || data.call !== entry.call) return;
        if (name === 'call/signal' && data.to !== endpoint) return;
        client.emit('direct/call', { name: name.slice(5), data });
        if (name === 'call/ended') {
          entry.ended = true;
          entry.close();
        }
      });
      entry.endpoint = endpoint;
      entry.end = () =>
        service.call(id, 'call/end', { call: entry.call }).catch(() => {});
      try {
        const result = await service.call(id, 'call/start', args);
        if (
          !matches(result.state) ||
          (entry.call && result.state.call !== entry.call)
        ) {
          unavailable();
        }
        if (entry.left && !entry.call) {
          entry.call = result.state.call;
          entry.end();
        }
        if (!entry.ended && calls.get(id) !== entry) unavailable();
        entry.call = result.state.call;
        return result;
      } catch (error) {
        entry.close();
        throw error;
      }
    };
    return { remote, signal, dial };
  };

  return { createNodes, api, linked };
};

export { createGuestRoutes };
