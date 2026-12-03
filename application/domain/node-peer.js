const SCOPES = /^hosted:(chat|feed):([a-z0-9-]{1,64})$/;
const TOKEN = /^[A-Za-z0-9_-]{43,86}$/;
const BEARER = /^Bearer ([A-Za-z0-9_-]{43,86})$/i;
const MAX_NODES = 32;
const MAX_SCOPES = 64;
const LEASE_MS = 5 * 60_000;
const REFRESH_MS = 60_000;
const RETRY_MS = 15_000;
const CHUNK_TIMEOUT = 30_000;
const MAX_CHUNK = 4 * 1024 * 1024;

const denied = () => new DomainError('nodepeer/denied');
const busy = () => new DomainError('nodepeer/busy');
const unavailable = () => new DomainError('nodepeer/unavailable');

const digest = (text) => node.crypto.createHash('sha256').update(text).digest();

const scopeOf = (scope) => {
  const match = typeof scope === 'string' ? SCOPES.exec(scope) : null;
  return match ? { scope, entity: match[1], id: match[2] } : null;
};

const scopesOf = (scopes) => {
  if (!Array.isArray(scopes) || scopes.length > MAX_SCOPES) return null;
  if (scopes.some((scope) => scopeOf(scope) === null)) return null;
  return new Set(scopes);
};

const originOf = (value) => {
  if (typeof value !== 'string' || value.length > 512) return null;
  try {
    const url = new node.url.URL(value);
    const local = url.hostname === '127.0.0.1' || url.hostname === '[::1]';
    if (
      (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== '/'
    ) {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
};

const loopback = (address) => {
  if (typeof address !== 'string') return false;
  if (address === '::1') return true;
  const ip = address.startsWith('::ffff:') ? address.slice(7) : address;
  return node.net.isIPv4(ip) && ip.startsWith('127.');
};

const safeTransport = (client, endpoint) => {
  const peer = client?.connection;
  if (peer?.transport !== 'websocket') return false;
  if (peer.secure && endpoint.startsWith('https:')) return true;
  return (
    endpoint.startsWith('http:') &&
    loopback(peer.localAddress) &&
    loopback(peer.remoteAddress)
  );
};

const peerList = (input) => {
  if (input === '') return new Map();
  try {
    if (typeof input !== 'string' || input.length > 128 * 1024) throw denied();
    const value = JSON.parse(input);
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw denied();
    }
    const rows = Object.entries(value);
    if (rows.length > MAX_NODES) throw denied();
    const peers = new Map();
    const tokens = new Set();
    for (const [text, entry] of rows) {
      const origin = originOf(text);
      const scopes = scopesOf(entry?.scopes);
      const token = entry?.token;
      if (
        !origin ||
        !scopes ||
        typeof token !== 'string' ||
        !TOKEN.test(token)
      ) {
        throw denied();
      }
      const hash = digest(token);
      const key = hash.toString('hex');
      if (peers.has(origin) || tokens.has(key)) throw denied();
      tokens.add(key);
      peers.set(origin, { hash, scopes });
    }
    return peers;
  } catch {
    throw new Error('Invalid node peer configuration');
  }
};

const parentSettings = () => {
  const value = config.nodeinfo.parent;
  if (!value) return null;
  const endpoint = originOf(value);
  const origin = originOf(config.nodeinfo.origin);
  const { parentToken, parentScopes } = config['node-peer'];
  if (!parentToken && !parentScopes.trim()) return null;
  const scopes = scopesOf(
    parentScopes
      .split(',')
      .map((scope) => scope.trim())
      .filter(Boolean),
  );
  if (
    !endpoint ||
    !origin ||
    endpoint === origin ||
    !scopes ||
    typeof parentToken !== 'string' ||
    !TOKEN.test(parentToken)
  ) {
    throw new Error('Invalid parent node configuration');
  }
  return { origin, endpoint, token: parentToken, scopes };
};

const availableScopes = async (requested, hosted) => {
  const selected = new Set();
  for (const scope of requested) {
    const approved = await domain.hosting.approved(scope);
    if (!approved) continue;
    if (hosted) {
      const available = await domain.hosting.resource(scopeOf(scope));
      if (!available) continue;
    }
    selected.add(scope);
  }
  return selected;
};

const sameScopes = (left, right) =>
  left.size === right.size &&
  Array.from(left).every((scope) => right.has(scope));

const publicState = (state) => {
  const material = npm.globalstorage.materialize(state);
  return material.fileId === undefined &&
    material.length === undefined &&
    material.binary === undefined &&
    material.private === undefined
    ? material
    : null;
};

const readableRoot = (material) =>
  typeof material.name === 'string' &&
  material.name.length > 0 &&
  material.name.length <= 4096 &&
  (material.joinPolicy ?? 'open') === 'open' &&
  ['public', 'unlisted'].includes(material.visibility ?? 'public');

const parentAuthorizer =
  (rules, selected, signal) => async (record, previous) => {
    signal.throwIfAborted();
    const { id, entity, scope, state } = record;
    const target = scopeOf(scope);
    let accept = false;
    if (!target || !selected.has(scope) || record.strategy !== 'mutable') {
      return { accept, sync: false };
    }
    const material = publicState(state);
    const delta = { entity, target: id, data: state };
    if (!material || !db.globalstorage.chat.validate(delta)) {
      return { accept, sync: false };
    }
    if (previous) {
      const prior = npm.globalstorage.materialize(previous.state);
      if (rules.violation({ record: prior, delta })) {
        return { accept, sync: false };
      }
      if (
        (entity === 'chat' || entity === 'feed') &&
        prior.created !== material.created
      ) {
        return { accept, sync: false };
      }
    }
    const hosting = domain.hosting;
    if (entity === target.entity && id === target.id) {
      if (readableRoot(material)) accept = await hosting.approved(scope);
    } else {
      accept = await hosting.permits(record, selected, material);
    }
    signal.throwIfAborted();
    return { accept, sync: accept };
  };

const rejectIncoming = () => ({ accept: false, sync: false });
const rejectOutgoing = () => false;

const readChunk = async (client, api, request, length, signal) => {
  if (!Number.isSafeInteger(length) || length <= 0 || length > MAX_CHUNK) {
    throw unavailable();
  }
  signal = AbortSignal.any([signal, AbortSignal.timeout(CHUNK_TIMEOUT)]);
  signal.throwIfAborted();
  const stream = client.createReadable();
  const cancel = () => stream.terminate().catch(() => {});
  const aborted = Promise.withResolvers();
  const stop = () => {
    cancel();
    aborted.reject(signal.reason);
  };
  const read = async () => {
    const bytes = Buffer.alloc(length);
    let filled = 0;
    for await (const chunk of stream) {
      signal.throwIfAborted();
      if (filled + chunk.byteLength > length) throw unavailable();
      bytes.set(chunk, filled);
      filled += chunk.byteLength;
    }
    if (filled !== length) throw unavailable();
    return bytes;
  };
  signal.addEventListener('abort', stop, { once: true });
  try {
    const check = async () => {
      const result = await api.fileChunk({ ...request, stream: stream.id });
      if (result?.id !== stream.id || result.size !== length) {
        throw unavailable();
      }
    };
    const [bytes] = await Promise.race([
      Promise.all([read(), check()]),
      aborted.promise,
    ]);
    signal.throwIfAborted();
    return bytes;
  } catch (error) {
    await cancel();
    throw error;
  } finally {
    signal.removeEventListener('abort', stop);
  }
};

({
  sessions: new Map(),
  origins: new Map(),
  admissions: null,
  active: null,
  connector: null,

  peers() {
    const state = domain['node-peer'];
    const raw = config['node-peer'].peers;
    if (state.admissions?.raw !== raw) {
      const peers = peerList(raw);
      for (const client of state.sessions.keys()) state.retire(client);
      state.admissions = { raw, peers };
    }
    return state.admissions.peers;
  },

  retire(client) {
    const service = domain['node-peer'];
    const session = service.sessions.get(client);
    if (!session) return;
    service.sessions.delete(client);
    if (service.origins.get(session.origin) === client) {
      service.origins.delete(session.origin);
    }
    clearTimeout(session.timer);
    session.controller.abort();
    client.off('close', session.close);
  },

  async admit(client, args) {
    const service = domain['node-peer'];
    const endpoint = originOf(config.nodeinfo.origin);
    if (
      !endpoint ||
      !safeTransport(client, endpoint) ||
      domain.auth.principal(client)
    ) {
      return denied();
    }
    const { origin: input, authorization, scopes } = args ?? {};
    const origin = originOf(input);
    const requested = scopesOf(scopes);
    const bearer =
      typeof authorization === 'string' ? BEARER.exec(authorization) : null;
    const token = bearer?.[1] ?? '';
    const grant = service.peers().get(origin);
    const hash = digest(token);
    const valid = node.crypto.timingSafeEqual(hash, grant?.hash ?? digest(''));
    if (
      !origin ||
      origin === endpoint ||
      !requested ||
      !token ||
      !valid ||
      !grant
    ) {
      return denied();
    }
    const holding = service.sessions.get(client);
    if (holding && holding.origin !== origin) return denied();
    const version = domain.hosting.version;
    const candidate = new Set(
      Array.from(requested).filter((scope) => grant.scopes.has(scope)),
    );
    let disconnected = false;
    const markDisconnected = () => {
      disconnected = true;
    };
    client.on('close', markDisconnected);
    let selected;
    try {
      selected = await availableScopes(candidate, true);
    } finally {
      client.off('close', markDisconnected);
    }
    const current = service.peers().get(origin);
    if (domain.hosting.version !== version || current !== grant) return busy();
    let session = service.sessions.get(client);
    if (
      disconnected ||
      domain.auth.principal(client) ||
      (session && session.origin !== origin)
    ) {
      return denied();
    }
    const earlier = service.origins.get(origin);
    if (earlier && earlier !== client) service.retire(earlier);
    if (!session || !sameScopes(session.selected, selected)) {
      service.retire(client);
      session = {
        origin,
        endpoint,
        selected,
        fileStreams: 0,
        id: node.crypto.randomUUID(),
        controller: new AbortController(),
        close: () => service.retire(client),
      };
      service.sessions.set(client, session);
      service.origins.set(origin, client);
      client.on('close', session.close);
    }
    session.expires = Date.now() + LEASE_MS;
    clearTimeout(session.timer);
    session.timer = setTimeout(session.close, LEASE_MS);
    session.timer.unref?.();
    const active = service.active;
    const parent =
      active && active.expires > Date.now() ? active.endpoint : null;
    return {
      endpoint,
      parent,
      session: session.id,
      scopes: [...selected].sort(),
      lease: LEASE_MS,
    };
  },

  current(client) {
    const service = domain['node-peer'];
    service.peers();
    const session = service.sessions.get(client);
    if (!session) return null;
    if (domain.auth.principal(client) || session.expires <= Date.now()) {
      service.retire(client);
      return null;
    }
    return session;
  },

  access(context) {
    const service = domain['node-peer'];
    const session = service.current(context?.client);
    if (!session) return null;
    const { controller, selected, id } = session;
    const { signal } = controller;
    const authorize = async (record) => {
      const material = publicState(record.state);
      return material
        ? domain.hosting.permits(record, selected, material)
        : false;
    };
    const version = id + ':' + domain.hosting.version;
    return {
      version,
      outbound: { signal, authorize },
      inbound: { signal, authorize: rejectIncoming },
    };
  },

  async channel(client, args) {
    const service = domain['node-peer'];
    const session = service.current(client);
    if (!session) return denied();
    const target = scopeOf(args?.scope);
    if (!target || !session.selected.has(target.scope)) return unavailable();
    const { replica } = db.globalstorage;
    const position = replica.position;
    const access = service.access({ client });
    const view = await replica.read(target.id);
    if (
      !view ||
      view.entity !== target.entity ||
      view.scope !== target.scope ||
      view.deleted
    ) {
      return unavailable();
    }
    const state = await replica.state(target.id);
    if (!state) return unavailable();
    const { id, entity, scope, revision, strategy, deleted } = view;
    const record = { id, entity, scope, revision, strategy, deleted, state };
    const allowed = await access.outbound.authorize(record);
    if (!allowed) return unavailable();
    if (
      replica.position !== position ||
      service.access({ client })?.version !== access.version
    ) {
      return busy();
    }
    return record;
  },

  mirrors(scope) {
    return parentSettings()?.scopes.has(scope) ?? false;
  },

  available(scope) {
    const service = domain['node-peer'];
    if (!service.mirrors(scope)) return true;
    return Boolean(
      service.active?.selected.has(scope) &&
      service.active.expires > Date.now(),
    );
  },

  setActive(next) {
    const service = domain['node-peer'];
    const current = service.active;
    service.active = next;
    if (current === next) return;
    if (
      !current ||
      !next ||
      current.endpoint !== next.endpoint ||
      current.session !== next.session ||
      !sameScopes(current.selected, next.selected)
    ) {
      domain.hosting.version++;
    }
  },

  connect(replica, report) {
    const settings = parentSettings();
    if (!settings) return null;
    const service = domain['node-peer'];
    if (service.connector) {
      throw new Error('A parent node is already configured');
    }
    const { origin, endpoint, token, scopes } = settings;
    if (
      endpoint.startsWith('https:') &&
      process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0'
    ) {
      throw new Error('Parent node TLS verification is disabled');
    }
    const client = metarhia.metacom.Metacom.create(
      endpoint.replace(/^http/, 'ws'),
    );
    const { Uplink } = npm.globalstorage;
    const source = node.path.resolve('application/static/authorship-rules.js');
    const rules = node.module.createRequire(source)(source);
    let generation = null;
    let uplink = null;
    let timer = null;
    let closed = false;
    let refreshing = false;

    const drop = () => {
      clearTimeout(timer);
      if (service.active?.controller === generation) service.setActive(null);
      generation?.abort();
      generation = null;
      uplink?.stop();
      uplink = null;
    };
    const failure = () =>
      report(new Error('Configured parent node is unavailable'));

    const access = () => {
      const active = service.active;
      if (active?.controller !== generation || active.expires <= Date.now()) {
        return null;
      }
      const { controller, selected, session } = active;
      const { signal } = controller;
      return {
        version: session + ':' + domain.hosting.version,
        inbound: {
          signal,
          authorize: parentAuthorizer(rules, selected, signal),
        },
        outbound: { signal, authorize: rejectOutgoing },
      };
    };

    const files = (scope) => {
      const active = service.active;
      const api = client.api.nodepeer;
      const allowed = active && scopes.has(scope);
      if (!allowed || !api?.fileManifest || !api.fileChunk) return null;
      const { controller, session } = active;
      const { signal } = controller;
      const check = () => {
        const current = service.active;
        return (
          client.active &&
          !signal.aborted &&
          current?.controller === controller &&
          current.session === session &&
          current.selected.has(scope) &&
          current.expires > Date.now()
        );
      };
      if (!check()) return null;
      return {
        signal,
        check,
        async manifest(request) {
          if (request.scope !== scope || !check()) throw unavailable();
          const result = await api.fileManifest(request);
          if (!check()) throw unavailable();
          return result?.manifest;
        },
        async chunk(request, length, signal) {
          if (request.scope !== scope || !check()) throw unavailable();
          const bytes = await readChunk(client, api, request, length, signal);
          if (!check()) throw unavailable();
          return bytes;
        },
      };
    };

    const bootstrap = async (api, selected, previous, signal) => {
      for (const scope of selected) {
        signal.throwIfAborted();
        const target = scopeOf(scope);
        if (previous?.has(scope)) {
          const current = await replica.read(target.id);
          if (
            current?.scope === scope &&
            current.entity === target.entity &&
            !current.deleted
          ) {
            continue;
          }
        }
        const record = await api.channel({ scope });
        if (
          record?.scope !== scope ||
          record.id !== target.id ||
          record.entity !== target.entity
        ) {
          throw new Error('Invalid parent resource');
        }
        await replica.receive([record], {
          signal,
          origin: 'node-parent',
          authorize: parentAuthorizer(rules, selected, signal),
        });
      }
    };

    const refresh = async () => {
      if (!generation || refreshing || closed) return;
      refreshing = true;
      const controller = generation;
      const { signal } = controller;
      try {
        if (!client.api.nodepeer?.admit) await client.load('nodepeer');
        const version = domain.hosting.version;
        const requested = await availableScopes(scopes, false);
        signal.throwIfAborted();
        const api = client.api.nodepeer;
        const requestedAt = Date.now();
        const grant = await api.admit({
          origin,
          authorization: 'Bearer ' + token,
          scopes: [...requested].sort(),
        });
        signal.throwIfAborted();
        const selected = scopesOf(grant?.scopes);
        if (
          grant?.endpoint !== endpoint ||
          typeof grant.session !== 'string' ||
          grant.session.length === 0 ||
          grant.session.length > 64 ||
          !Number.isInteger(grant.lease) ||
          grant.lease < REFRESH_MS ||
          grant.lease > LEASE_MS ||
          !selected ||
          Array.from(selected).some((scope) => !requested.has(scope))
        ) {
          throw new Error('Parent node admission failed');
        }
        const announced = originOf(grant.parent);
        if (
          (grant.parent !== null && !announced) ||
          announced === origin ||
          announced === endpoint
        ) {
          throw new Error('Invalid parent link');
        }
        const previous = service.active;
        await bootstrap(api, selected, previous?.selected, signal);
        signal.throwIfAborted();
        const expires = requestedAt + grant.lease;
        if (expires <= Date.now()) throw new Error('Parent node lease expired');
        if (domain.hosting.version !== version) {
          throw new Error('Hosting selection changed');
        }
        service.setActive({
          controller,
          endpoint,
          parent: announced,
          selected,
          session: grant.session,
          expires,
        });
        if (!uplink || previous?.parent !== announced) {
          uplink?.stop();
          uplink = new Uplink(replica, client, {
            endpoint,
            parent: announced,
            name: 'node-parent',
            access,
          });
          uplink.on('error', failure);
          uplink.start();
        }
        const renewIn = Math.max(0, expires - Date.now() - 1_000);
        timer = setTimeout(refresh, Math.min(REFRESH_MS, renewIn));
        timer.unref?.();
      } catch {
        if (!signal.aborted && !closed) {
          if (service.active?.controller === controller) {
            service.setActive(null);
          }
          uplink?.stop();
          uplink = null;
          failure();
          timer = setTimeout(refresh, RETRY_MS);
          timer.unref?.();
        }
      } finally {
        refreshing = false;
        if (generation && controller !== generation && !closed) {
          refresh().catch(failure);
        }
      }
    };

    const opened = () => {
      if (closed) return;
      drop();
      generation = new AbortController();
      refresh().catch(failure);
    };
    client.on('open', opened);
    client.on('close', drop);
    client.on('error', failure);

    const connector = {
      endpoint,
      files,
      get parent() {
        return service.active?.parent ?? null;
      },
      close() {
        if (closed) return;
        closed = true;
        service.connector = null;
        drop();
        client.off('open', opened);
        client.off('close', drop);
        client.off('error', failure);
        client.close();
      },
    };
    service.connector = connector;
    client.open().catch(failure);
    return connector;
  },
});
