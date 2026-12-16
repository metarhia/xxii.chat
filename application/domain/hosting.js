const CHANNELS = new Set(['chat', 'feed']);
const CHANNEL_ID = /^[a-z0-9-]{1,64}$/;
const HOSTED_SCOPE = /^hosted:(chat|feed):([a-z0-9-]{1,64})$/;
const CONTROL_SCOPE = 'local:hosting';
const CHAT_ONLY = new Set(['call', 'recording']);
const ATTACHED = new Set(['file', 'attachment', 'vote', 'reaction']);
const SELECTION_LIMIT = 256;
const PAGE_LIMIT = 64;
const CREATE_FIELDS = new Set(['name', 'icon', 'description', 'created']);

const fail = (code) => new DomainError(code);
const scopeOf = (entity, id) => `hosted:${entity}:${id}`;
const controlId = (scope) => `hosting:${scope}`;

const parse = (scope) => {
  const match = typeof scope === 'string' ? HOSTED_SCOPE.exec(scope) : null;
  if (!match) return null;
  const [, entity, id] = match;
  return { scope, entity, id };
};

const readable = (data, discover) => {
  const name = data?.name;
  if (typeof name !== 'string' || name.length === 0 || name.length > 4096) {
    return false;
  }
  const { visibility = 'public', joinPolicy = 'open' } = data;
  if (joinPolicy !== 'open') return false;
  return visibility === 'public' || (visibility === 'unlisted' && !discover);
};

const label = (value, limit) =>
  typeof value === 'string' ? value.slice(0, limit) : '';

const knownRecord = ({ id, entity }, target, data) => {
  if (id.includes(':')) return false;
  if (CHANNELS.has(entity)) return id === target.id && entity === target.entity;
  if (entity === 'post') {
    return target.entity === 'feed' && data.feed === target.id;
  }
  if (entity === 'message') {
    return (
      data.chat === target.id &&
      (target.entity === 'chat' || db.globalstorage.chat.isFeedComment(data))
    );
  }
  if (CHAT_ONLY.has(entity)) {
    return target.entity === 'chat' && data.chat === target.id;
  }
  return ATTACHED.has(entity) && data.chat === target.id;
};

const authorOf = (entity, data) => {
  if (CHANNELS.has(entity)) return data.owner;
  if (entity === 'call') return data.host;
  return data.author;
};

const sameBindings = (left, right) =>
  ['message', 'reaction', 'label', 'occurrence', 'fileId', 'checksum'].every(
    (field) => left[field] === right[field],
  ) &&
  (left.proof === undefined || left.proof === right.proof);

const matches = (record, target) =>
  record?.entity === target.entity && record.scope === target.scope;

const createFields = (fields, owner) => {
  if (
    !fields ||
    typeof fields !== 'object' ||
    Array.isArray(fields) ||
    Object.keys(fields).some((key) => !CREATE_FIELDS.has(key))
  ) {
    return null;
  }
  const { name, icon, description, created } = fields;
  if (typeof name !== 'string' || !name.trim() || name.length > 4096) {
    return null;
  }
  if (icon !== undefined && (typeof icon !== 'string' || icon.length > 64)) {
    return null;
  }
  if (
    description !== undefined &&
    (typeof description !== 'string' || description.length > 4096)
  ) {
    return null;
  }
  if (!Number.isSafeInteger(created) || created < 0) return null;
  const data = { name, created, owner };
  if (icon !== undefined) data.icon = icon;
  if (description !== undefined) data.description = description;
  return data;
};

const localApproval = (record) =>
  record?.entity === 'hosting' &&
  record.scope === CONTROL_SCOPE &&
  record.data?.enabled === true;

({
  connections: new WeakMap(),
  grants: new WeakMap(),
  changing: new Set(),
  version: 0,
  control: new AbortController(),

  refreshPermissions() {
    const hosting = domain.hosting;
    hosting.version++;
    hosting.control.abort();
    hosting.control = new AbortController();
  },

  parse,

  scope(entity, id) {
    if (!CHANNELS.has(entity) || typeof id !== 'string') return null;
    return CHANNEL_ID.test(id) ? scopeOf(entity, id) : null;
  },

  async principal(client) {
    const auth = domain.auth;
    const session = auth.principal(client);
    if (!session) return null;
    const { sessionId, deviceId, userId } = session;
    const store = await auth.shared().cache.get(userId);
    const status = await store?.status();
    const entry = status?.state.devices.get(deviceId);
    const current = auth.principal(client);
    if (!entry || current?.sessionId !== sessionId) return null;
    return { ...current, head: status.head, perms: entry.perms };
  },

  connection(client, principal) {
    const hosting = domain.hosting;
    const { sessionId } = principal;
    const current = hosting.connections.get(client);
    if (current?.sessionId === sessionId) return current;
    current?.control.abort();
    const state = {
      sessionId,
      control: new AbortController(),
      selected: new Set(),
      version: 0,
      cataloguing: false,
    };
    hosting.connections.set(client, state);
    return state;
  },

  async approved(scope) {
    if (domain.hosting.changing.has(scope)) return false;
    const override = await db.globalstorage.products.read(controlId(scope), {
      entity: 'hosting',
      scope: CONTROL_SCOPE,
    });
    if (domain.hosting.changing.has(scope)) return false;
    if (override === null) return config.hosting.resources.includes(scope);
    return localApproval(override);
  },

  async resource(target) {
    if (!domain['node-peer'].available(target.scope)) return false;
    const record = await db.globalstorage.products.read(target.id, target);
    return matches(record, target) && readable(record.data, false);
  },

  async catalogue(client, args) {
    const hosting = domain.hosting;
    const { entity, after = null, limit = 32 } = args ?? {};
    if (
      !CHANNELS.has(entity) ||
      (after !== null &&
        (typeof after !== 'string' || !CHANNEL_ID.test(after))) ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > PAGE_LIMIT
    ) {
      return fail('hosting/invalid');
    }
    const principal = await hosting.principal(client);
    if (!principal) return fail('auth/required');
    const state = hosting.connection(client, principal);
    if (state.cataloguing) return fail('hosting/busy');
    const version = hosting.version;
    state.cataloguing = true;
    try {
      const resources = [];
      const { storage, productRecord } = db.globalstorage;
      let position = after;
      for (;;) {
        const where = position ? { externalId: { gt: position } } : {};
        const page = await storage.query({
          entity,
          where,
          limit: PAGE_LIMIT,
          sort: 'externalId',
        });
        for (const row of page.items) {
          const { id, scope, data } = productRecord(row);
          position = id;
          if (scope !== hosting.scope(entity, id) || !readable(data, true)) {
            continue;
          }
          if (!domain['node-peer'].available(scope)) continue;
          const approved = await hosting.approved(scope);
          if (!approved) continue;
          resources.push({
            id,
            scope,
            entity,
            name: data.name,
            icon: label(data.icon, 64),
            description: label(data.description, 4096),
            selected: state.selected.has(scope),
          });
          if (resources.length > limit) break;
        }
        if (resources.length > limit || page.items.length < PAGE_LIMIT) {
          if (!page.items.length && page.truncated) return fail('hosting/busy');
          break;
        }
      }
      const current = await hosting.principal(client);
      if (current?.sessionId !== principal.sessionId) {
        return fail('auth/required');
      }
      if (hosting.version !== version) return fail('hosting/busy');
      const more = resources.length > limit;
      if (more) resources.pop();
      const cursor = more ? resources.at(-1).id : null;
      return { resources, cursor };
    } finally {
      state.cataloguing = false;
    }
  },

  async select(client, args) {
    const hosting = domain.hosting;
    const { scope, selected } = args ?? {};
    const target = parse(scope);
    if (!target || typeof selected !== 'boolean') {
      return fail('hosting/invalid');
    }
    const principal = await hosting.principal(client);
    if (!principal) return fail('auth/required');
    const version = hosting.version;
    if (selected) {
      const approved = await hosting.approved(scope);
      const available = approved ? await hosting.resource(target) : false;
      if (!available) return fail('hosting/unavailable');
    }
    const current = await hosting.principal(client);
    if (current?.sessionId !== principal.sessionId) {
      return fail('auth/required');
    }
    if (selected && hosting.version !== version) {
      return fail('hosting/unavailable');
    }
    const state = hosting.connection(client, principal);
    const result = {
      scope,
      selected,
      writable: selected && hosting.writable(current, scope),
    };
    if (state.selected.has(scope) === selected) return result;
    if (selected && state.selected.size >= SELECTION_LIMIT) {
      return fail('hosting/limit');
    }
    if (selected) state.selected.add(scope);
    else state.selected.delete(scope);
    state.control.abort();
    state.control = new AbortController();
    state.version++;
    return result;
  },

  async create(client, args) {
    const hosting = domain.hosting;
    const { scope, fields } = args ?? {};
    const target = parse(scope);
    if (target && domain['node-peer'].mirrors(scope)) {
      return fail('hosting/unavailable');
    }
    if (!target) return fail('hosting/invalid');
    const principal = await hosting.principal(client);
    if (!principal) return fail('auth/required');
    if (!principal.perms.includes('send-message')) return fail('auth/denied');
    const data = createFields(fields, principal.userId);
    if (data === null) return fail('hosting/invalid');
    if (hosting.changing.has(scope)) return fail('hosting/busy');
    hosting.changing.add(scope);
    hosting.refreshPermissions();
    try {
      return await hosting.originate(client, target, data, principal);
    } finally {
      hosting.changing.delete(scope);
      hosting.refreshPermissions();
    }
  },

  async originate(client, target, fields, principal) {
    const { products } = db.globalstorage;
    const { id, entity, scope } = target;
    const approvalId = controlId(scope);
    const override = await products.read(approvalId, {
      entity: 'hosting',
      scope: CONTROL_SCOPE,
    });
    const approved =
      override === null
        ? config.hosting.resources.includes(scope)
        : localApproval(override);
    const operator = config.hosting.operators.includes(principal.deviceId);
    if (!approved && !operator) return fail('hosting/approval-required');
    const previous = await products.read(id, target);
    if (previous) {
      const same =
        matches(previous, target) &&
        !previous.deleted &&
        previous.data.owner === principal.userId &&
        previous.data.created === fields.created;
      if (!approved || !same) return fail('hosting/unavailable');
      return domain.hosting.created(client, principal, previous);
    }
    const current = await domain.hosting.principal(client);
    if (
      current?.sessionId !== principal.sessionId ||
      !current.perms.includes('send-message')
    ) {
      return fail('auth/denied');
    }
    await products.set(entity, scope, id, fields, { expectedRevision: null });
    if (!approved) {
      await products.set(
        'hosting',
        CONTROL_SCOPE,
        approvalId,
        { enabled: true },
        { sync: 'local', expectedRevision: override?.revision ?? null },
      );
    }
    const record = await products.read(id, target);
    return domain.hosting.created(client, principal, record);
  },

  async created(client, principal, record) {
    const { id, entity, scope, data } = record;
    const current = await domain.hosting.principal(client);
    if (current?.sessionId !== principal.sessionId) {
      return fail('auth/required');
    }
    return { scope, record: { id, entity, value: data } };
  },

  async configure(client, args) {
    const hosting = domain.hosting;
    const { scope, enabled } = args ?? {};
    if (!parse(scope) || typeof enabled !== 'boolean') {
      return fail('hosting/invalid');
    }
    const principal = await hosting.principal(client);
    if (!principal || !config.hosting.operators.includes(principal.deviceId)) {
      return fail('auth/denied');
    }
    if (hosting.changing.has(scope)) return fail('hosting/busy');
    hosting.changing.add(scope);
    hosting.refreshPermissions();
    try {
      await db.globalstorage.products.set(
        'hosting',
        CONTROL_SCOPE,
        controlId(scope),
        { enabled },
        { sync: 'local' },
      );
      return { scope, enabled };
    } finally {
      hosting.changing.delete(scope);
      hosting.refreshPermissions();
    }
  },

  async permits(record, selected, data) {
    const hosting = domain.hosting;
    const { scope, entity } = record;
    if (!selected.has(scope)) return false;
    const target = parse(scope);
    if (!target) return false;
    const approved = await hosting.approved(scope);
    if (!approved) return false;
    const { chat } = db.globalstorage;
    const known =
      entity === chat.PROFILE_PHOTO
        ? await chat.isProfilePhotoReference(record, data)
        : knownRecord(record, target, data);
    if (!known) return false;
    if (CHANNELS.has(entity) && record.deleted) return readable(data, false);
    const available = await hosting.resource(target);
    if (!available) return false;
    if (CHANNELS.has(entity)) return readable(data, false);
    if (!ATTACHED.has(entity)) return true;
    const { message } = data;
    return (
      typeof message === 'string' && message.length > 0 && message.length <= 128
    );
  },

  async canRead(client, id) {
    const hosting = domain.hosting;
    if (typeof id !== 'string' || id.length === 0 || id.length > 128) {
      return false;
    }
    const principal = await hosting.principal(client);
    if (!principal) return false;
    const link = hosting.connection(client, principal);
    const { signal } = link.control;
    const version = hosting.version;
    const record = await db.globalstorage.products.read(id);
    if (!record || record.deleted) return false;
    const permitted = await hosting.permits(record, link.selected, record.data);
    if (!permitted) return false;
    const current = await hosting.principal(client);
    return (
      !signal.aborted &&
      current?.sessionId === principal.sessionId &&
      hosting.version === version
    );
  },

  async syncScopes(selected) {
    const hosting = domain.hosting;
    const scopes = [];
    for (const scope of selected) {
      const target = parse(scope);
      if (!target) continue;
      const approved = await hosting.approved(scope);
      if (!approved) continue;
      if (await hosting.resource(target)) scopes.push(scope);
    }
    return scopes;
  },

  async grant(client) {
    const hosting = domain.hosting;
    if (!client) return fail('auth/required');
    const principal = await hosting.principal(client);
    if (!principal) {
      const peer = domain['node-peer'].current(client);
      if (!peer) return fail('auth/required');
      const signal = AbortSignal.any([
        peer.controller.signal,
        hosting.control.signal,
      ]);
      const scopes = await hosting.syncScopes(peer.selected);
      const node = await npm.globalstorage.digest('xxii:hosting:node', [
        peer.origin,
      ]);
      return hosting.publishGrant(
        client,
        scopes,
        [],
        null,
        signal,
        peer.origin,
        `node:${node}`,
      );
    }
    const selection = hosting.connection(client, principal);
    const authority = domain.auth.permissionSignal(
      client,
      principal.sessionId,
      principal.head,
    );
    const signal = AbortSignal.any([
      authority,
      selection.control.signal,
      hosting.control.signal,
    ]);
    signal.throwIfAborted();
    const scopes = await hosting.syncScopes(selection.selected);
    signal.throwIfAborted();
    const writable = scopes.filter((scope) =>
      hosting.writable(principal, scope),
    );
    return hosting.publishGrant(
      client,
      scopes,
      writable,
      principal.userId,
      signal,
      principal.head,
      principal.deviceId,
    );
  },

  async publishGrant(
    client,
    scopes,
    writable,
    userId,
    signal,
    identity,
    replica,
  ) {
    const hosting = domain.hosting;
    const { permissions, hostedSync } = db.globalstorage;
    const { hostedRules } = hostedSync;
    const rules = hostedRules(scopes, ['read']);
    const checkpoint = domain['node-peer'].current(client)?.checkpoint;
    if (checkpoint) {
      rules.push({
        entity: 'anchor',
        scope: 'audit',
        read: true,
        write: true,
      });
    }
    if (writable.length) {
      rules.push(...hostedRules(writable, ['write', 'delete'], { userId }));
    }
    const files = await domain.files.storageGrants(client, scopes, writable);
    rules.push(...files.rules);
    const policyId = await npm.globalstorage.digest('xxii:hosting:1', [
      identity,
      checkpoint ?? null,
      userId,
      scopes.slice().sort(),
      writable.slice().sort(),
    ]);
    const prior = hosting.grants.get(client);
    signal.throwIfAborted();
    if (prior && !prior.signal.aborted && prior.policyId === policyId) {
      return { token: prior.token, policyId };
    }
    if (prior) permissions.revoke(prior.token);
    if (!rules.length) rules.push({ read: false, write: false, delete: false });
    const filter = (meta, data) => hosting.validateRecord(meta, data);
    const validate = (meta, data, previous) =>
      hosting.validateWrite(meta, data, previous);
    const token = permissions.grant(rules, {
      client,
      signal,
      validate,
      filter,
      resource: files.resource,
      replica,
    });
    const access = permissions.use(token, { client });
    hosting.grants.set(client, { token, policyId, signal: access.signal });
    return { token, policyId };
  },

  writable(principal, scope) {
    return (
      principal.perms.includes('send-message') &&
      !domain['node-peer'].mirrors(scope)
    );
  },

  async validateRecord(meta, data) {
    const { productRecord, chat, hostedSync } = db.globalstorage;
    const record = productRecord({ ...meta, data });
    if (!record || data.externalId !== record.id) return false;
    const { entity, scope } = meta;
    const { id, data: material } = record;
    const target = parse(scope);
    if (!target) return false;
    const known =
      entity === chat.PROFILE_PHOTO
        ? await hostedSync.validHostedPhoto(record, material)
        : knownRecord(record, target, material);
    if (!known || !chat.validateValue(entity, id, material)) return false;
    if (CHANNELS.has(entity)) return readable(material, false);
    if (
      entity === 'file' &&
      (material.fileId !== undefined || material.length !== undefined)
    ) {
      return false;
    }
    if (!ATTACHED.has(entity)) return true;
    const { message } = material;
    return (
      typeof message === 'string' && message.length > 0 && message.length <= 128
    );
  },

  async validateWrite(meta, data, previous, parent = false) {
    const candidate = data ?? previous;
    if (!candidate) return false;
    const valid = await domain.hosting.validateRecord(meta, candidate);
    if (!valid) return false;
    const {
      id,
      entity,
      data: material,
    } = db.globalstorage.productRecord({ ...meta, data: candidate });
    if (!previous && (!data || (CHANNELS.has(entity) && !parent))) return false;
    if (previous && previous.externalId !== candidate.externalId) return false;
    const { chat } = db.globalstorage;
    const author = authorOf(entity, material);
    if (entity === 'reaction') {
      const { message, reaction } = material;
      const expected = `${message}/${author}/${reaction}`;
      if (id !== expected) return false;
    }
    if (entity === 'vote') {
      const { message, label, occurrence } = material;
      const input = JSON.stringify([message, author, label, occurrence]);
      const digest = node.crypto.hash('sha256', input);
      if (id !== `vote-${digest}`) return false;
    }
    if (!previous) return true;
    const old = previous;
    if (authorOf(entity, old) !== author) return false;
    if (CHANNELS.has(entity) && old.created !== material.created) return false;
    if (entity === chat.PROFILE_PHOTO) {
      return (
        old.chat === material.chat &&
        (old.proof === undefined || old.proof === material.proof)
      );
    }
    return sameBindings(old, material);
  },
});
