const SCOPES = /^hosted:(chat|feed):([a-z0-9-]{1,64})$/;
const TOKEN = /^[A-Za-z0-9_-]{43,86}$/;
const BEARER = /^Bearer ([A-Za-z0-9_-]{43,86})$/i;
const MAX_NODES = 32;
const MAX_SCOPES = 64;
const LEASE_MS = 5 * 60_000;
const REFRESH_MS = 60_000;
const RETRY_MS = 15_000;

const busy = () => new DomainError('nodepeer/busy');
const denied = () => new DomainError('nodepeer/denied');
const unavailable = () => new DomainError('nodepeer/unavailable');

const digest = (text) => node.crypto.hash('sha256', text, 'buffer');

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

const checkpointPin = (value) => {
  if (value === undefined || value === null) return null;
  const { chain, signer, publicKey } = value;
  if (
    typeof chain !== 'string' ||
    !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(chain) ||
    typeof signer !== 'string' ||
    !/^[A-Za-z0-9_-]{1,120}$/.test(signer) ||
    typeof publicKey !== 'string' ||
    publicKey.length > 4096 ||
    !publicKey.startsWith('-----BEGIN PUBLIC KEY-----')
  ) {
    throw new Error('Invalid node checkpoint identity');
  }
  return { chain, signer, publicKey };
};

const issuerOf = async (pin) => {
  if (!pin) return null;
  const publicKey = await npm.globalstorage.importKey(
    pin.publicKey,
    'sign',
    'public',
  );
  return { chain: pin.chain, signer: pin.signer, publicKey };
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
      peers.set(origin, {
        hash,
        scopes,
        checkpoint: checkpointPin(entry.checkpoint),
      });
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
  const input = config['node-peer'].parentCheckpoint;
  const checkpoint = input ? checkpointPin(JSON.parse(input)) : null;
  const raw = config['node-peer'].parentRecovery;
  const recovery = raw ? JSON.parse(raw) : null;
  if (
    recovery &&
    (recovery.endpoint !== endpoint ||
      ![recovery.previous, recovery.candidate].every((id) =>
        /^[0-9a-f]{64}$/.test(id),
      ) ||
      typeof recovery.replica !== 'string')
  ) {
    throw new Error('Invalid parent recovery approval');
  }
  return { origin, endpoint, token: parentToken, scopes, checkpoint, recovery };
};

// The accepted parent header belongs to the endpoint, even if its scope grant
// changes its delta cursor. Holds and retired headers stay local.
const parentTrust = (settings, report) => {
  const { endpoint, recovery } = settings;
  const { products } = db.globalstorage;
  const local = { entity: 'selected-uplink', scope: 'local:node-parent' };
  let lastNotice = '';
  const read = () => products.read(endpoint, local);
  const fingerprint = (header) =>
    header
      ? npm.globalstorage.digest('xxii:parent-checkpoint:1', header)
      : null;
  const write = async (row, data, signal, id = endpoint) => {
    const changed = await products.set(local.entity, local.scope, id, data, {
      sync: 'local',
      revision: row?.revision ?? null,
      signal,
    });
    if (changed === false) throw busy();
  };
  return async ({
    issuer,
    current,
    fetchEvidence,
    replica,
    onHold,
    signal,
  }) => {
    let record = await read();
    let accepted = record?.data.accepted ?? null;
    let held = record?.data.held ?? null;
    let candidate = null;
    let reason = '';
    let started = false;
    const save = async (header, hold) => {
      if (!current()) throw unavailable();
      await write(record, { accepted: header, held: hold }, signal);
      record = await read();
      accepted = record.data.accepted;
      held = record.data.held;
      if (!current()) throw unavailable();
    };
    const accept = async () => {
      if (
        held ||
        (candidate && record?.data.accepted?.signature !== candidate.signature)
      ) {
        await save(candidate, null);
      }
      lastNotice = '';
      started = true;
    };
    const suspend = async (reported) => {
      const previous = await fingerprint(accepted);
      const next = {
        reason: held?.reason === 'integrity' ? 'integrity' : reason || reported,
        endpoint,
        replica,
        previous,
        candidate: await fingerprint(candidate),
      };
      const changed =
        !held ||
        held.reason !== next.reason ||
        held.previous !== previous ||
        held.replica !== replica ||
        held.candidate !== next.candidate;
      if (held?.reason !== 'integrity' && changed) {
        await save(accepted, { ...next, header: candidate });
      }
      const notice = JSON.stringify(next);
      if (notice !== lastNotice) {
        report(new Error(`Parent synchronization suspended ${notice}`));
        lastNotice = notice;
      }
    };
    const deny = async (why) => {
      reason = why;
      if (started && current()) {
        await suspend(why);
        onHold();
      }
      return false;
    };
    const verify = async (boundary) => {
      candidate = null;
      reason = '';
      if (!current() || boundary.replica !== replica) {
        return deny('identity');
      }
      if (issuer || accepted) {
        const signed = await npm.globalstorage.verifyCheckpoint(
          boundary.anchor,
          issuer,
        );
        if (!signed) {
          return deny('unverified');
        }
        candidate = boundary.anchor;
      }
      if (held?.reason === 'integrity') return deny('integrity');
      if (accepted && accepted.signature !== candidate.signature) {
        const compare = (evidence) =>
          npm.globalstorage.compareAnchor(accepted, candidate, {
            publicKey: issuer.publicKey,
            evidence,
          });
        let relation = await compare(boundary.evidence);
        if (relation === 'unverifiable') {
          const proof = await fetchEvidence(accepted);
          if (
            proof.replica === replica &&
            proof.anchor?.signature === candidate.signature
          ) {
            relation = await compare(proof.evidence);
          }
        }
        if (relation !== 'same' && relation !== 'extends') {
          return deny(
            ['rollback', 'conflict'].includes(relation)
              ? 'integrity'
              : 'unverified',
          );
        }
      }
      if (started) await accept();
      return current();
    };
    const approved = async (prior, args) => {
      if (!recovery || !current() || !accepted || !candidate || !held) {
        return false;
      }
      const before = await fingerprint(prior ?? accepted);
      const after = await fingerprint(args.anchor);
      if (
        recovery.replica !== replica ||
        !args.anchor ||
        recovery.previous !== before ||
        recovery.candidate !== after ||
        held.previous !== recovery.previous ||
        candidate.signature !== args.anchor.signature
      ) {
        return false;
      }
      const verified = await npm.globalstorage.verifyCheckpoint(
        candidate,
        issuer,
      );
      return verified && current();
    };
    const recover = async (sync) => {
      const decision = { approve: true, anchor: candidate, replica };
      const allowed = await approved(accepted, decision);
      if (!allowed) return false;
      await sync.recover(decision);
      const archived = `checkpoint:${recovery.previous}`;
      const existing = await products.read(archived, local);
      if (!existing) {
        await write(
          null,
          { endpoint, header: accepted, disputed: held.header },
          signal,
          archived,
        );
      }
      await save(candidate, null);
      return true;
    };
    const compareAnchor = (prior, next, evidence) => {
      // Existing core cursors can predate the endpoint-wide local trust record.
      if (!accepted) accepted = prior;
      return npm.globalstorage.compareAnchor(prior, next, {
        publicKey: issuer?.publicKey,
        evidence,
      });
    };
    return {
      verify,
      accept,
      suspend,
      recover,
      compareAnchor,
      verifyRecovery: approved,
    };
  };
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

  usesCheckpoints() {
    return (
      !!parentSettings()?.checkpoint ||
      Array.from(domain['node-peer'].peers().values()).some(
        (peer) => !!peer.checkpoint,
      )
    );
  },

  async checkpointIssuer(client, commitment) {
    const session = domain['node-peer'].current(client);
    if (
      !session?.checkpoint ||
      session.checkpoint.chain !== commitment?.chain ||
      session.checkpoint.signer !== commitment.signer
    ) {
      return null;
    }
    const issuer = await issuerOf(session.checkpoint);
    return domain['node-peer'].current(client) === session ? issuer : null;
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
        checkpoint: grant.checkpoint,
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
      active?.trusted && active.expires > Date.now() ? active.endpoint : null;
    return {
      endpoint,
      parent,
      session: session.id,
      replica: db.globalstorage.storage.replica,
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

  mirrors(scope) {
    return parentSettings()?.scopes.has(scope) ?? false;
  },

  available(scope) {
    const service = domain['node-peer'];
    if (!service.mirrors(scope)) return true;
    return Boolean(
      service.active?.trusted &&
      service.active.selected.has(scope) &&
      service.active.expires > Date.now(),
    );
  },

  setActive(next) {
    const service = domain['node-peer'];
    const current = service.active;
    if (current === next) return;
    const changed =
      !current ||
      !next ||
      current.endpoint !== next.endpoint ||
      current.session !== next.session ||
      !sameScopes(current.selected, next.selected);
    clearTimeout(current?.permissionTimer);
    service.active = next;
    if (next) {
      next.trusted = !changed && current?.trusted;
      next.permissionControl = changed
        ? new AbortController()
        : current.permissionControl;
      next.permissionTimer = setTimeout(
        () => {
          if (service.active === next) service.setActive(null);
        },
        Math.max(0, next.expires - Date.now()),
      );
      next.permissionTimer.unref?.();
    }
    if (changed) {
      current?.permissionControl.abort();
      domain.hosting.refreshPermissions();
    }
  },

  connect(storage, report) {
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
    const { Permissions } = npm.globalstorage;
    const { hostedRules } = db.globalstorage.hostedSync;
    const trust = parentTrust(settings, report);
    let generation = null;
    let remoteToken = '';
    let retiring = Promise.resolve();
    let timer = null;
    let closed = false;
    let refreshing = false;

    const drop = () => {
      clearTimeout(timer);
      if (service.active?.controller === generation) service.setActive(null);
      generation?.abort();
      generation = null;
      remoteToken = '';
      retiring = storage.sync.detach();
    };
    const failure = () =>
      report(new Error('Configured parent node is unavailable'));

    const download = async (scope, reference, options = {}) => {
      const active = service.active;
      if (
        !active?.trusted ||
        !active.selected.has(scope) ||
        active.expires <= Date.now()
      ) {
        throw unavailable();
      }
      const signals = [
        active.controller.signal,
        active.permissionControl.signal,
      ];
      if (options.signal) signals.push(options.signal);
      const signal = AbortSignal.any(signals);
      const result = await storage.sync.download(reference, {
        ...options,
        signal,
      });
      signal.throwIfAborted();
      return result;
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
          typeof grant.replica !== 'string' ||
          !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(grant.replica) ||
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
        if (storage.sync.state.status === 'suspended') {
          await storage.sync.detach();
        }
        if (!client.api.hosting?.grant) await client.load('hosting');
        const accessGrant = await client.api.hosting.grant({});
        signal.throwIfAborted();
        if (!accessGrant?.token || !accessGrant.policyId) throw denied();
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
        if (
          accessGrant.token !== remoteToken ||
          storage.sync.state.status !== 'active'
        ) {
          await retiring;
          const rules = hostedRules(selected, ['write', 'delete', 'sync']);
          const permissionSignal = AbortSignal.any([
            signal,
            service.active.permissionControl.signal,
          ]);
          const files = await domain.files.mirrorGrants(selected);
          rules.push(...files.rules);
          const options = {
            signal: permissionSignal,
            resource: files.resource,
            validate: (meta, data, previous) =>
              domain.hosting.validateWrite(meta, data, previous, true),
          };
          const anchorIssuer = await issuerOf(settings.checkpoint);
          if (anchorIssuer) {
            rules.push({
              entity: 'anchor',
              scope: 'audit',
              read: true,
              sync: true,
            });
          }
          const access = Permissions.local(rules, options);
          const current = () =>
            !permissionSignal.aborted &&
            service.active?.session === grant.session &&
            service.active.expires > Date.now();
          const trustPolicy = await trust({
            issuer: anchorIssuer,
            current,
            replica: grant.replica,
            signal: permissionSignal,
            onHold: () => {
              if (service.active?.session === grant.session) {
                service.setActive(null);
              }
            },
            fetchEvidence: (since) =>
              client.api.globalstorage.boundary({
                token: accessGrant.token,
                since,
              }),
          });
          const attached = await storage.sync.switch(client, {
            access,
            peer: endpoint,
            anchorIssuer,
            verify: trustPolicy.verify,
            compareAnchor: trustPolicy.compareAnchor,
            verifyRecovery: trustPolicy.verifyRecovery,
            checkpointKey: anchorIssuer?.publicKey,
            verifyAnchor: (checkpoint) =>
              npm.globalstorage.verifyCheckpoint(checkpoint, anchorIssuer),
            token: accessGrant.token,
            policyId: accessGrant.policyId,
          });
          signal.throwIfAborted();
          if (attached.status !== 'active') {
            await trustPolicy.suspend(attached.reason);
            if (await trustPolicy.recover(storage.sync)) {
              report(
                new Error(
                  'Parent recovery approved. Requesting a fresh grant.',
                ),
              );
            }
            throw unavailable();
          }
          await trustPolicy.accept();
          if (!current()) throw unavailable();
          if (!service.active.trusted) {
            service.active.trusted = true;
            domain.hosting.refreshPermissions();
          }
          remoteToken = accessGrant.token;
        }
        if (settings.checkpoint) await storage.sync.anchor();
        const renewIn = Math.max(0, expires - Date.now() - 1_000);
        timer = setTimeout(refresh, Math.min(REFRESH_MS, renewIn));
        timer.unref?.();
      } catch {
        if (!signal.aborted && !closed) {
          if (service.active?.controller === controller) {
            service.setActive(null);
          }
          remoteToken = '';
          retiring = storage.sync.detach();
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
      download,
      get parent() {
        return service.active?.parent ?? null;
      },
      async close() {
        if (closed) return;
        closed = true;
        service.connector = null;
        drop();
        client.off('open', opened);
        client.off('close', drop);
        client.off('error', failure);
        await client.close();
        await retiring;
      },
    };
    service.connector = connector;
    client.open().catch(failure);
    return connector;
  },
});
