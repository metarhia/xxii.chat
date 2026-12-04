const OWNER_TIMEOUT = 3000;
const RPC_TIMEOUT = 10_000;
const OWNER = 'xxii:storage-owner';
const FIND_OWNER = 'xxii:storage-needed';
const RELEASE_OWNER = 'xxii:storage-release';
const CONTROL_TYPES = new Set([
  'metacom:connect',
  'metacom:ping',
  'metacom:disconnect',
  'metacom:online',
  'metacom:offline',
]);

const createStorageRelay = ({ check, current, report }) => {
  let owner = null;
  let lookup = null;
  let available = Promise.withResolvers();

  const reset = (client) => client?.postMessage({ type: 'metacom:reset' });

  const drop = async (entry, notify = true) => {
    if (owner !== entry) return;
    owner = null;
    entry.port.close();
    available = Promise.withResolvers();
    if (!notify) return;
    const clients = await self.clients.matchAll({ type: 'window' });
    for (const client of clients) {
      if (client.id !== entry.client.id) reset(client);
    }
  };

  const clientOf = (event) => {
    const { source } = event;
    if (source?.type !== 'window') return null;
    return new URL(source.url).origin === self.location.origin ? source : null;
  };

  const find = async () => {
    const pending = available.promise;
    const clients = await self.clients.matchAll({
      type: 'window',
      includeUncontrolled: true,
    });
    for (const client of clients) client.postMessage({ type: FIND_OWNER });
    const deadline = Promise.withResolvers();
    const timer = setTimeout(() => deadline.resolve(null), OWNER_TIMEOUT);
    try {
      return await Promise.race([pending, deadline.promise]);
    } finally {
      clearTimeout(timer);
    }
  };

  const ownerOf = () => {
    if (owner) return Promise.resolve(owner);
    lookup ??= find().finally(() => (lookup = null));
    return lookup;
  };

  const relay = async ({ data, ports }, client) => {
    const active = await ownerOf();
    if (!active) {
      for (const port of ports) port.close();
      if (data.type === 'metacom:ping') reset(client);
      return;
    }
    active.port.postMessage(
      { type: 'control', data, clientId: client.id },
      ports,
    );
  };

  const fromHost = async ({ data, ports }) => {
    if (data.type === 'reset') {
      reset(await self.clients.get(data.clientId));
      return;
    }
    const [port] = ports;
    if (!port) return;
    try {
      let value;
      if (data.type === 'check') value = await check();
      if (data.type === 'current') value = await current();
      if (data.type === 'clients') {
        const clients = await self.clients.matchAll({
          type: 'window',
          includeUncontrolled: true,
        });
        value = clients.map(({ id }) => ({ id }));
      }
      port.postMessage({ value });
    } catch (error) {
      port.postMessage({ error: error.message });
    } finally {
      port.close();
    }
  };

  const message = (event) => {
    const type = event.data?.type;
    if (!CONTROL_TYPES.has(type) && type !== OWNER && type !== RELEASE_OWNER) {
      return false;
    }
    const client = clientOf(event);
    if (!client) return true;
    if (type === OWNER) {
      const [port] = event.ports;
      if (!port) return true;
      if (owner) event.waitUntil(drop(owner, owner.client.id !== client.id));
      const entry = { client, port };
      owner = entry;
      port.onmessage = (incoming) => fromHost(incoming).catch(report);
      port.addEventListener('close', () => drop(entry).catch(report), {
        once: true,
      });
      available.resolve(entry);
    } else if (type === RELEASE_OWNER) {
      if (owner?.client.id === client.id) event.waitUntil(drop(owner));
    } else {
      event.waitUntil(relay(event, client).catch(report));
    }
    return true;
  };

  const request = async (type, data, signal) => {
    const active = await ownerOf();
    if (!active) return null;
    signal?.throwIfAborted();
    const channel = new MessageChannel();
    const reply = Promise.withResolvers();
    const timeout = setTimeout(() => reply.resolve(null), RPC_TIMEOUT);
    const abort = () => reply.reject(signal.reason);
    signal?.addEventListener('abort', abort, { once: true });
    channel.port1.onmessage = ({ data: answer }) => reply.resolve(answer);
    try {
      active.port.postMessage({ type, data }, [channel.port2]);
      return await reply.promise;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abort);
      channel.port1.close();
    }
  };

  const appearance = async () => (await request('appearance'))?.value ?? '';

  const serve = async (incoming) => {
    const { url, method, headers, signal } = incoming;
    const response = await request(
      'serve',
      { url, method, headers: [...headers] },
      signal,
    );
    if (response?.status) return new Response(response.body, response);
    return new Response('Storage is unavailable', { status: 503 });
  };

  return { message, appearance, serve };
};

export { createStorageRelay };
