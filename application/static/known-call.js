import { Emitter } from './metautil.js';

const CALL_ACTIONS = [
  'start',
  'active',
  'join',
  'leave',
  'ping',
  'update',
  'signal',
  'admit',
  'deny',
  'host',
  'end',
  'link',
  'handoff',
  'decline',
];

const CALL_EVENTS = [
  'state',
  'signal',
  'ended',
  'admitted',
  'denied',
  'removed',
  'ringing',
  'request',
  'handoff',
  'transferred',
];

const createKnownCall = (known, route) => {
  const api = known;
  const call = new Emitter();
  const listener = ({ token, name, value }) => {
    if (token === route && CALL_EVENTS.includes(name)) call.emit(name, value);
  };
  api.on('callEvent', listener);
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    api.off('callEvent', listener);
    await api.closeCall({ token: route });
  };
  for (const method of CALL_ACTIONS) {
    call[method] = (args) => api.call({ token: route, method, args });
  }
  return { call, close };
};

export { CALL_ACTIONS, CALL_EVENTS, createKnownCall };
