import { answered } from './coded-error.js';

const NODE_UNITS = new Set([
  'admission',
  'call',
  'ice',
  'presence',
  'signal',
  'stream',
  'video',
]);

const retiredOwner = () =>
  Object.assign(new Error('Storage owner retired'), { code: 'ECLOSED' });

const createOwnerLifecycle = ({ install, open, resume, report }) => {
  let current = null;
  let replacing = null;
  let retired = false;

  function begin() {
    const incarnation = { owner: null, services: null };
    const openOwner = async (context) => {
      const services = await open(context);
      incarnation.services = services;
      return services;
    };
    const end = () => {
      incarnation.services?.close().catch(() => {});
      if (current !== incarnation) return;
      current = null;
      replacing = replace(incarnation);
    };
    incarnation.owner = install(openOwner);
    incarnation.owner.signal.addEventListener('abort', end, { once: true });
    return incarnation;
  }

  async function replace(ended) {
    await ended.owner.close().catch(report);
    replacing = null;
    if (retired) return;
    current ??= begin();
    if (ended.services) ready().then(resume).catch(report);
  }

  async function ready() {
    if (replacing) {
      await replacing;
      return ready();
    }
    if (retired) throw retiredOwner();
    current ??= begin();
    const incarnation = current;
    await incarnation.owner.ready();
    return incarnation.services;
  }

  const start = () => {
    if (!replacing && !retired) current ??= begin();
  };

  const retire = async () => {
    retired = true;
    const ended = current;
    current = null;
    await replacing;
    await ended?.owner.close();
  };

  return { ready, start, retire };
};

const recordingHost = (proxy, removers) => ({
  register(unit, methods, options) {
    const remove = proxy.register(unit, answered(methods), options);
    removers.push(remove);
    return remove;
  },
  broadcast: (name, data) => proxy.broadcast(name, data),
  port: (id) => proxy.port(id),
  get server() {
    return proxy.server;
  },
});

const closeServices = (owned) => {
  let closing = null;
  const close = async () => {
    const { host, transfer, removers, stops, lifetime } = owned;
    const errors = [];
    const attempt = async (task) => {
      try {
        await task();
      } catch (error) {
        errors.push(error);
      }
    };
    lifetime.abort();
    await attempt(() => host?.server?.close());
    await attempt(() => transfer?.close());
    while (removers.length > 0) await attempt(removers.pop());
    while (stops.length > 0) await attempt(stops.pop());
    if (errors.length > 0) throw errors[0];
  };
  return () => {
    closing ??= close();
    return closing;
  };
};

const composeServices = async (options) => {
  const { storage, proxy, transfer, compose, report } = options;
  const removers = [];
  const owned = {
    storage,
    host: recordingHost(proxy, removers),
    transfer: null,
    removers,
    stops: [],
    lifetime: new AbortController(),
  };
  const close = closeServices(owned);
  try {
    owned.transfer = transfer(owned.host);
    const services = await compose(owned);
    return { ...services, close };
  } catch (error) {
    await close().catch(report);
    throw error;
  }
};

const isUnsupported = (error) =>
  error?.code === 'ECORRUPT' &&
  error.message === 'Unsupported storage metadata';

const unsupportedStorage = () => {
  let unsupported = false;
  let proxy = null;
  const announce = () => {
    if (unsupported) proxy?.broadcast('storage/unsupported', {});
  };
  const attach = (target) => {
    proxy = target;
    proxy.on('connect', announce);
  };
  const guard = async (open) => {
    try {
      const value = await open();
      unsupported = false;
      return value;
    } catch (error) {
      if (!isUnsupported(error)) throw error;
      unsupported = true;
      announce();
      return null;
    }
  };
  return { attach, guard };
};

export { createOwnerLifecycle, closeServices, composeServices, recordingHost };
export { NODE_UNITS, unsupportedStorage };
