const HOST_LOCK = 'xxii:storage-runtime';
const WORKER_PATH = './storage-worker.js';
const RETRY_MS = 500;
const OWNER = 'xxii:storage-owner';
const FIND_OWNER = 'xxii:storage-needed';
const RELEASE_OWNER = 'xxii:storage-release';
const RPC_TIMEOUT = 10_000;
const bindings = new WeakSet();

const bindStorageHost = (service, initial) => {
  if (bindings.has(service)) return;
  bindings.add(service);
  let waiting = null;
  let host = null;
  let hidden = false;

  const connect = (target = service.controller ?? initial) => {
    if (!host || !target || target.state === 'redundant') return;
    const now = Date.now();
    if (host.target === target && now - host.announced < RETRY_MS) return;
    const channel = new MessageChannel();
    host.target = target;
    host.announced = now;
    host.worker.postMessage(OWNER, [channel.port1]);
    target.postMessage({ type: OWNER }, [channel.port2]);
  };

  const elect = () => {
    if (waiting || hidden) return;
    const abort = new AbortController();
    waiting = abort;
    navigator.locks
      .request(HOST_LOCK, { signal: abort.signal }, async () => {
        if (abort.signal.aborted) return;
        const worker = new Worker(new URL(WORKER_PATH, import.meta.url), {
          type: 'module',
        });
        const closed = Promise.withResolvers();
        host = { worker, closed, target: null, announced: 0 };
        worker.addEventListener('error', closed.resolve, { once: true });
        worker.addEventListener('message', ({ data }) => {
          if (data === RELEASE_OWNER) closed.resolve();
        });
        connect();
        try {
          await closed.promise;
        } finally {
          host?.target?.postMessage({ type: RELEASE_OWNER });
          worker.terminate();
          host = null;
        }
      })
      .catch(() => {})
      .finally(() => {
        waiting = null;
        if (!hidden) setTimeout(elect, RETRY_MS);
      });
  };

  service.addEventListener('controllerchange', () => connect());
  service.addEventListener('message', ({ data, source }) => {
    if (
      data?.type === FIND_OWNER &&
      source === (service.controller ?? initial)
    ) {
      connect(source);
    }
  });
  globalThis.addEventListener('pagehide', () => {
    hidden = true;
    waiting?.abort();
    host?.closed.resolve();
  });
  globalThis.addEventListener('pageshow', () => {
    hidden = false;
    elect();
  });
  elect();
};

const createStorageHost = ({
  serve,
  appearance,
  connect,
  control,
  start,
  report,
}) => {
  let gateway = null;
  const request = async (type) => {
    if (!gateway) throw new Error('Storage worker has no service worker');
    const active = gateway;
    const channel = new MessageChannel();
    const reply = Promise.withResolvers();
    const timer = setTimeout(
      () => reply.reject(new Error('Service worker timed out')),
      RPC_TIMEOUT,
    );
    channel.port1.onmessage = ({ data }) => {
      if (data.error) reply.reject(new Error(data.error));
      else reply.resolve(data.value);
    };
    try {
      active.postMessage({ type }, [channel.port2]);
      return await reply.promise;
    } finally {
      clearTimeout(timer);
      channel.port1.close();
    }
  };

  const handle = async (event) => {
    const { type, data, clientId } = event.data;
    const [port] = event.ports;
    if (type === 'control') {
      if (data.type === 'metacom:connect') {
        await connect(data, clientId, port);
      } else if (!control(data)) {
        gateway?.postMessage({ type: 'reset', clientId });
      }
      return;
    }
    if (!port) return;
    try {
      if (type === 'appearance') {
        port.postMessage({ value: await appearance() });
      } else if (type === 'serve') {
        const url = new URL(data.url);
        const request = new Request(url, {
          method: data.method,
          headers: data.headers,
        });
        const response = await serve(request, url);
        const { body, status, headers } = response;
        port.postMessage(
          { body, status, headers: [...headers] },
          body ? [body] : [],
        );
      }
    } catch (error) {
      port.postMessage({ error: error.message });
    } finally {
      port.close();
    }
  };

  self.addEventListener('message', ({ data, ports }) => {
    if (data !== OWNER || ports.length !== 1) return;
    gateway?.close();
    const [port] = ports;
    gateway = port;
    port.onmessage = (event) => handle(event).catch(report);
    start().catch((error) => {
      report(error);
      self.postMessage(RELEASE_OWNER);
    });
  });
  return { request };
};

export { bindStorageHost, createStorageHost };
