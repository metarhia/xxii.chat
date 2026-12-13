const MODULES = [
  ['scopes', 'scopes.js'],
  ['operation', 'protected-operation.js'],
  ['canonical', 'canonical.js'],
  ['ids', 'ids.js'],
  ['record', 'conversation-record.js'],
  ['proof', 'membership-proof.js'],
  ['cover', 'checkpoint-cover.js'],
  ['checkpoint', 'checkpoint.js'],
];
const OP = 'opaque-operation';
const ENVELOPE = 'opaque-envelope';
const EVIDENCE_SCOPE = 'local:opaque-evidence:';
const HEX = /^[a-f0-9]{64}$/;

const mailboxId = (entity, scope, seq) =>
  entity + '-' + scope.slice(EVIDENCE_SCOPE.length) + '-' + seq;
const CAPABILITIES = {
  personal: {
    write: ['write-personal'],
    read: ['read-personal', 'store-ciphertext'],
    receive: 'read-personal',
  },
  direct: {
    write: ['send-message'],
    read: ['read-direct', 'store-ciphertext'],
    receive: 'read-direct',
  },
};

const { fail } = lib.shared;

const isFailure = (value) => value instanceof DomainError;

const digestOf = (text) => node.crypto.hash('sha256', text);

const isList = (value, max) => Array.isArray(value) && value.length <= max;

const isPosition = (value) => Number.isSafeInteger(value) && value >= 0;

({
  errors: {
    'auth/required': 'Authentication is required',
    'auth/denied': 'Permission denied',
    'auth/revoked': 'Device is revoked',
    'protected/scope': 'Unsupported scope',
    'protected/forbidden': 'Scope belongs to another user',
    'protected/size': 'Request is too large',
    'protected/invalid': 'Invalid request',
    'protected/quota': 'Quota exceeded',
    'protected/rate': 'Too many requests',
  },

  scopes: new Map(),
  states: new WeakMap(),
  lib: null,
  quotaTail: Promise.resolve(),
  scopeCount: null,

  library() {
    domain.protected.lib ??= Object.fromEntries(
      MODULES.map(([name, file]) => [name, lib.shared.load(file)]),
    );
    return domain.protected.lib;
  },

  now() {
    return Date.now();
  },

  async authorize(client, text, kind, table = CAPABILITIES) {
    const principal = domain.auth.principal(client);
    if (principal === null) return fail('auth/required');
    let scope = null;
    try {
      scope = domain.protected.library().scopes.parseScope(text);
    } catch {
      return fail('protected/scope');
    }
    const rules = table[scope.class];
    if (rules === undefined) return fail('protected/scope');
    const isAllowed = await domain.protected.isParticipant(scope, principal);
    if (!isAllowed) return fail('protected/forbidden');
    let denied = null;
    for (const capability of rules[kind]) {
      const result = await domain.auth.require(client, capability, scope);
      if (!isFailure(result)) return { principal, scope, capability };
      if (result.code !== 'auth/denied') return result;
      denied = result;
    }
    return denied ?? fail('auth/denied');
  },

  async isParticipant(scope, principal) {
    if (scope.class === 'personal') return scope.userId === principal.userId;
    const { conversation } = scope;
    const talks = domain.conversation;
    await talks.load();
    const isOpen = talks.established(conversation);
    return isOpen && talks.involves(conversation, principal.userId);
  },

  touch(client, count) {
    const { states } = domain.protected;
    const { window, rate } = config.protected;
    const now = domain.protected.now();
    let state = states.get(client);
    if (state === undefined || now - state.start >= window) {
      state = { start: now, count: 0, scopes: state?.scopes ?? new Set() };
      states.set(client, state);
    }
    state.count += count;
    if (state.count > rate) throw fail('protected/rate');
    return state;
  },

  async open(scope) {
    if (!config.protected.persist) throw fail('protected/storage-disabled');
    const { scopes } = domain.protected;
    const id = digestOf(scope.text);
    let slot = scopes.get(id);
    if (slot === undefined) {
      slot = { value: null, promise: null };
      slot.promise = domain.protected.load(id, scope);
      slot.promise.then(
        (value) => {
          slot.value = value;
        },
        () => scopes.delete(id),
      );
    } else {
      scopes.delete(id);
    }
    scopes.set(id, slot);
    const entry = await slot.promise;
    domain.protected.evict();
    return entry;
  },

  evict() {
    const { scopes } = domain.protected;
    for (const [id, slot] of scopes) {
      if (scopes.size <= config.protected.scopes) return;
      const isBusy = slot.value === null || slot.value.subscribers.size > 0;
      if (!isBusy) scopes.delete(id);
    }
  },

  async registerScope(scope) {
    const service = domain.protected;
    const reserve = async () => {
      if (!config.protected.persist) return fail('protected/storage-disabled');
      const { products } = db.globalstorage;
      const id = 'opaque-scope-' + digestOf(scope.text);
      const entity = 'opaque-scope';
      const namespace = 'local:opaque-scopes';
      if (await products.read(id, { entity, scope: namespace })) return true;
      if (service.scopeCount === null) {
        let count = 0;
        for await (const record of products.scan(entity, namespace)) {
          if (record.data.registered) count++;
        }
        service.scopeCount = count;
      }
      if (service.scopeCount >= config.protected.users) {
        return fail('protected/quota');
      }
      await products.set(
        entity,
        namespace,
        id,
        { registered: true },
        { sync: 'local' },
      );
      service.scopeCount++;
      return true;
    };
    const pending = service.quotaTail.then(reserve);
    service.quotaTail = pending.catch(() => {});
    return pending;
  },

  validRecord(record, data) {
    const { id, entity, scope, deleted } = record;
    const { seq, digest, text } = data;
    const valid =
      config.protected.persist &&
      !deleted &&
      scope.startsWith(EVIDENCE_SCOPE) &&
      HEX.test(scope.slice(EVIDENCE_SCOPE.length)) &&
      Number.isSafeInteger(seq) &&
      seq > 0 &&
      id === mailboxId(entity, scope, seq) &&
      HEX.test(digest);
    if (
      !valid ||
      typeof text !== 'string' ||
      (text !== '' && digest !== digestOf(text))
    ) {
      return false;
    }
    const { ids } = domain.protected.library();
    const limits = config.protected;
    if (entity === ENVELOPE) {
      return (
        seq <= limits.envelopes &&
        Object.keys(data).length === 4 &&
        text !== '' &&
        text.length <= limits.envelope &&
        ids.isDeviceId(data.recipient)
      );
    }
    return (
      seq <= limits.scopeRecords &&
      Object.keys(data).length === 5 &&
      text.length <= limits.record &&
      ids.isDeviceId(data.device) &&
      ids.isRandomId(data.operation)
    );
  },

  async load(id, scope) {
    const registered = await domain.protected.registerScope(scope);
    if (isFailure(registered)) throw registered;
    const namespace = EVIDENCE_SCOPE + id;
    const entry = {
      id,
      text: scope.text,
      namespace,
      lengths: [],
      keys: new Map(),
      size: 0,
      horizon: 0,
      envelopes: [],
      known: new Set(),
      acks: new Map(),
      subscribers: new Set(),
      tail: Promise.resolve(),
    };
    const { products } = db.globalstorage;
    const read = async (entity, consume) => {
      for await (const record of products.scan(entity, namespace)) {
        if (!domain.protected.validRecord(record, record.data)) {
          throw fail('protected/invalid');
        }
        consume(record.data);
      }
    };
    await read(OP, (data) => domain.protected.indexOp(entry, data));
    await read(ENVELOPE, ({ seq, recipient, text, digest }) => {
      entry.envelopes[seq - 1] = { seq, recipient, text, digest };
      entry.known.add(digest);
    });
    for (const [index, length] of entry.lengths.entries()) {
      if (length === undefined || (length === 0 && entry.horizon !== index)) {
        throw fail('protected/invalid');
      }
      if (length === 0) entry.horizon++;
    }
    return entry;
  },

  indexOp(entry, { seq, device, operation, digest, text }) {
    const length = Buffer.byteLength(text);
    entry.lengths[seq - 1] = length;
    entry.keys.set(device + '/' + operation, { seq, digest });
    entry.size += length;
  },

  confirm(client, principal, scope, kind) {
    return async () => {
      const found = await domain.protected.authorize(client, scope.text, kind);
      if (isFailure(found)) throw found;
      const current = found.principal;
      if (
        current.sessionId !== principal.sessionId ||
        current.deviceId !== principal.deviceId ||
        current.userId !== principal.userId
      ) {
        throw fail('auth/required');
      }
      return true;
    };
  },

  serial(entry, task) {
    const next = entry.tail.then(task, task);
    entry.tail = next.catch(() => {});
    return next;
  },

  checkOp(text, scope, principal) {
    const { operation } = domain.protected.library();
    const isText = typeof text === 'string';
    if (!isText || text.length > config.protected.record) {
      return { code: 'protected/size' };
    }
    let header = null;
    try {
      header = operation.readOperation(text).header;
    } catch {
      return { code: 'protected/record' };
    }
    if (header.scope !== scope.text) return { code: 'protected/scope' };
    if (header.userId !== principal.userId) return { code: 'protected/user' };
    if (header.deviceId !== principal.deviceId) {
      return { code: 'protected/device' };
    }
    return { header };
  },

  async checkEnvelope(text, scope, principal) {
    const { canonical, ids } = domain.protected.library();
    const isText = typeof text === 'string';
    if (!isText || text.length > config.protected.envelope) {
      return { code: 'protected/size' };
    }
    let body = null;
    try {
      body = canonical.parseCanonical(text, config.protected.envelope);
    } catch {
      return { code: 'protected/record' };
    }
    const { recipient } = body;
    const { userId, deviceId } = principal;
    const isSender = body.scope === scope.text && body.userId === userId;
    if (!isSender || body.deviceId !== deviceId) {
      return { code: 'protected/user' };
    }
    const users = [body.owner, body.recipientUser];
    const isPair = users.every((id) => domain.protected.involves(scope, id));
    if (!isPair) return { code: 'protected/user' };
    if (!ids.isDeviceId(recipient)) return { code: 'protected/record' };
    const store = await domain.protected.membershipOf(
      scope,
      body.recipientUser,
    );
    const status = store === null ? null : await store.status();
    const entry = status?.state.devices.get(recipient);
    const perm = CAPABILITIES[scope.class].receive;
    const isAllowed = entry?.perms.includes(perm) === true;
    return isAllowed ? { recipient } : { code: 'protected/recipient' };
  },

  involves(scope, userId) {
    if (scope.class === 'personal') return scope.userId === userId;
    return domain.conversation.involves(scope.conversation, userId);
  },

  async membershipOf(scope, userId) {
    if (scope.class === 'personal') {
      const { cache } = domain.auth.shared();
      return cache.get(userId);
    }
    return domain.conversation.membership(userId);
  },

  async push(client, args) {
    try {
      const { scope: text, ops = [], envelopes = [] } = args ?? {};
      const found = await domain.protected.authorize(client, text, 'write');
      if (isFailure(found)) return found;
      const { batch } = config.protected;
      if (!isList(ops, batch) || !isList(envelopes, batch)) {
        return fail('protected/size');
      }
      domain.protected.touch(client, ops.length + envelopes.length);
      const entry = await domain.protected.open(found.scope);
      return await domain.protected.serial(entry, () =>
        domain.protected.store(client, entry, found, ops, envelopes),
      );
    } catch (error) {
      return isFailure(error) ? error : fail('protected/invalid');
    }
  },

  async store(client, entry, found, ops, envelopes) {
    const { principal, scope } = found;
    const limits = config.protected;
    const results = [];
    const fresh = [];
    let bytes = 0;
    for (const text of ops) {
      const checked = domain.protected.checkOp(text, scope, principal);
      if (checked.code) {
        results.push({ status: 'rejected', code: checked.code });
        continue;
      }
      const { header } = checked;
      const key = `${header.deviceId}/${header.opId}`;
      const digest = digestOf(text);
      const known =
        entry.keys.get(key) ?? fresh.find((item) => item.key === key);
      if (known !== undefined) {
        const isSame = known.digest === digest;
        const status = isSame ? 'duplicate' : 'rejected';
        const code = isSame ? undefined : 'protected/conflict';
        results.push({ status, seq: known.seq, code });
        continue;
      }
      const seq = entry.lengths.length + fresh.length + 1;
      fresh.push({ key, digest, text, header, seq });
      bytes += Buffer.byteLength(text);
      results.push({ status: 'stored', seq });
    }
    const count = entry.lengths.length + fresh.length;
    const isFull = count > limits.scopeRecords;
    if (isFull || entry.size + bytes > limits.scopeBytes) {
      return fail('protected/quota');
    }
    const items = await domain.protected.screen(entry, found, envelopes);
    if (items.fresh.length + entry.envelopes.length > limits.envelopes) {
      return fail('protected/quota');
    }
    const lease = {
      check: domain.protected.confirm(client, principal, scope, 'write'),
      signal: domain.auth.permissionSignal(
        client,
        principal.sessionId,
        principal.currentHead,
      ),
    };
    if (fresh.length > 0) {
      await domain.protected.appendOps(entry, fresh, lease);
    }
    if (items.fresh.length > 0) {
      await domain.protected.appendEnv(entry, items, lease);
    }
    await lease.check();
    if (fresh.length > 0 || items.fresh.length > 0) {
      await domain.protected.notify(entry, client, {
        ops: fresh.length > 0,
        envelopes: items.fresh.length > 0,
      });
    }
    return {
      ops: results,
      envelopes: items.results,
      head: entry.lengths.length,
      envelopeHead: entry.envelopes.length,
    };
  },

  async screen(entry, found, envelopes) {
    const { principal, scope } = found;
    const results = [];
    const fresh = [];
    const perDevice = new Map();
    for (const item of entry.envelopes) {
      const count = perDevice.get(item.recipient) ?? 0;
      perDevice.set(item.recipient, count + 1);
    }
    for (const text of envelopes) {
      const checked = await domain.protected.checkEnvelope(
        text,
        scope,
        principal,
      );
      if (checked.code) {
        results.push({ status: 'rejected', code: checked.code });
        continue;
      }
      const digest = digestOf(text);
      const isKnown =
        entry.known.has(digest) || fresh.some((i) => i.digest === digest);
      if (isKnown) {
        results.push({ status: 'duplicate' });
        continue;
      }
      const used = perDevice.get(checked.recipient) ?? 0;
      if (used >= config.protected.perDevice) {
        results.push({ status: 'rejected', code: 'protected/quota' });
        continue;
      }
      perDevice.set(checked.recipient, used + 1);
      const seq = entry.envelopes.length + fresh.length + 1;
      fresh.push({ seq, recipient: checked.recipient, text, digest });
      results.push({ status: 'stored', seq });
    }
    return { fresh, results };
  },

  async save(entry, entity, fields, signal) {
    const scope = entry.namespace;
    const id = mailboxId(entity, scope, fields.seq);
    const { products } = db.globalstorage;
    const previous =
      fields.text === '' ? await products.read(id, { entity, scope }) : null;
    const data = { ...previous?.data, ...fields };
    if (!domain.protected.validRecord({ id, entity, scope }, data)) {
      throw fail('protected/invalid');
    }
    await products.set(entity, scope, id, data, { signal, sync: 'local' });
  },

  async appendOps(entry, fresh, lease) {
    const records = fresh.map(({ seq, header, digest, text }) => ({
      seq,
      device: header.deviceId,
      operation: header.opId,
      digest,
      text,
    }));
    await lease.check();
    for (const record of records) {
      await domain.protected.save(entry, OP, record, lease.signal);
      domain.protected.indexOp(entry, record);
    }
  },

  async appendEnv(entry, items, lease) {
    await lease.check();
    for (const item of items.fresh) {
      await domain.protected.save(entry, ENVELOPE, item, lease.signal);
      entry.envelopes.push(item);
      entry.known.add(item.digest);
    }
  },

  async notify(entry, source, hint) {
    const scope = entry.text;
    const send = async (client) => {
      try {
        const grant = await domain.protected.authorize(client, scope, 'read');
        if (isFailure(grant)) {
          entry.subscribers.delete(client);
          return;
        }
        await client.emit('protected/head', {
          scope,
          head: entry.lengths.length,
          envelopeHead: entry.envelopes.length,
          ...hint,
        });
      } catch {
        entry.subscribers.delete(client);
      }
    };
    const clients = [...entry.subscribers].filter(
      (client) => client !== source,
    );
    await Promise.all(clients.map(send));
  },

  async slice(entry, after, limit) {
    const { products } = db.globalstorage;
    const seqs = [];
    const max = Math.min(limit, config.protected.page);
    let bytes = 0;
    for (let i = after; i < entry.lengths.length && seqs.length < max; i++) {
      const length = entry.lengths[i];
      if (seqs.length > 0 && bytes + length > config.protected.pageBytes) break;
      seqs.push(i + 1);
      bytes += length;
    }
    const scope = entry.namespace;
    const read = async (seq) => {
      const id = mailboxId(OP, scope, seq);
      const record = await products.read(id, { entity: OP, scope });
      const { text } = record?.data ?? {};
      if (typeof text !== 'string') throw fail('protected/invalid');
      return { seq, text };
    };
    return Promise.all(seqs.map(read));
  },

  async pull(client, args) {
    try {
      const { scope: text, after = 0, limit = 64 } = args ?? {};
      const { envelopesAfter = 0, ack } = args ?? {};
      const found = await domain.protected.authorize(client, text, 'read');
      if (isFailure(found)) return found;
      const isShape =
        isPosition(after) && isPosition(envelopesAfter) && isPosition(limit);
      if (!isShape) return fail('protected/invalid');
      domain.protected.touch(client, 1);
      const { principal, scope, capability } = found;
      const entry = await domain.protected.open(scope);
      return await domain.protected.serial(entry, async () => {
        const head = entry.lengths.length;
        const isReader = capability !== 'store-ciphertext';
        if (isReader && isPosition(ack)) {
          entry.acks.set(principal.deviceId, Math.min(ack, head));
        }
        const { horizon } = entry;
        const isBehind = after < horizon;
        const records = isBehind
          ? []
          : await domain.protected.slice(entry, after, limit);
        const max = config.protected.page;
        const mine = isReader
          ? entry.envelopes.filter(
              (item) =>
                item.recipient === principal.deviceId &&
                item.seq > envelopesAfter,
            )
          : [];
        const envelopes = mine
          .slice(0, Math.min(limit, max))
          .map(({ seq, text }) => ({ seq, text }));
        const acks = isReader
          ? [...entry.acks]
              .filter(([deviceId]) => deviceId !== principal.deviceId)
              .map(([deviceId, position]) => ({ deviceId, position }))
          : [];
        const confirm = domain.protected.confirm(
          client,
          principal,
          scope,
          'read',
        );
        await confirm();
        return {
          records,
          envelopes,
          head,
          horizon,
          envelopeHead: entry.envelopes.length,
          acks,
        };
      });
    } catch (error) {
      return isFailure(error) ? error : fail('protected/invalid');
    }
  },

  async compact(entry, horizon, lease) {
    const before = entry.size;
    await lease.check();
    while (entry.horizon < horizon) {
      const i = entry.horizon;
      await domain.protected.save(
        entry,
        OP,
        { seq: i + 1, text: '' },
        lease.signal,
      );
      entry.size -= entry.lengths[i];
      entry.lengths[i] = 0;
      entry.horizon++;
    }
    return before - entry.size;
  },

  async prune(client, args) {
    try {
      const text = args?.scope;
      const found = await domain.protected.authorize(client, text, 'write');
      if (isFailure(found)) return found;
      const { principal, scope } = found;
      if (scope.class !== 'personal') return fail('protected/scope');
      domain.protected.touch(client, 1);
      const { cache } = domain.auth.shared();
      const store = await cache.get(principal.userId);
      if (store === null) return fail('auth/revoked');
      const { state } = await store.status();
      if (state.admin !== principal.deviceId) return fail('auth/denied');
      const entry = await domain.protected.open(scope);
      return await domain.protected.serial(entry, async () => {
        const { cover } = domain.protected.library();
        const entries = [...entry.keys].map(([key, item]) => {
          const [deviceId, opId] = key.split('/');
          return { deviceId, opId, digest: item.digest };
        });
        const applied = await store.checkpoints();
        const scopeText = scope.text;
        const done = await cover.coverOf({
          scope: scopeText,
          entries,
          applied,
        });
        if (!done.covered) return fail('protected/uncovered');
        const horizon = entry.lengths.length;
        const write = domain.protected.confirm(
          client,
          principal,
          scope,
          'write',
        );
        const confirm = async () => {
          await write();
          const { state } = await store.status();
          if (state.admin !== principal.deviceId) throw fail('auth/denied');
          return true;
        };
        const signal = domain.auth.permissionSignal(
          client,
          principal.sessionId,
          principal.currentHead,
        );
        const bytes = await domain.protected.compact(entry, horizon, {
          check: confirm,
          signal,
        });
        return { horizon, bytes };
      });
    } catch (error) {
      return isFailure(error) ? error : fail('protected/invalid');
    }
  },

  async subscribe(client, args) {
    try {
      const found = await domain.protected.authorize(
        client,
        args?.scope,
        'read',
      );
      if (isFailure(found)) return found;
      const entry = await domain.protected.open(found.scope);
      const state = domain.protected.touch(client, 1);
      const { principal, scope } = found;
      await domain.protected.confirm(client, principal, scope, 'read')();
      if (!domain.auth.isSignedIn(client, principal)) {
        return fail('auth/required');
      }
      if (!entry.subscribers.has(client)) {
        if (entry.subscribers.size >= config.protected.subscribers) {
          return fail('protected/quota');
        }
        entry.subscribers.add(client);
        if (!state.scopes.has(entry.id)) {
          state.scopes.add(entry.id);
          client.on('close', () => entry.subscribers.delete(client));
        }
      }
      return {
        source: db.globalstorage.storage.replica,
        head: entry.lengths.length,
        envelopeHead: entry.envelopes.length,
      };
    } catch (error) {
      return isFailure(error) ? error : fail('protected/invalid');
    }
  },
});
