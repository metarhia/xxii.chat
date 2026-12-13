const ENTITY = 'conversation-evidence';
const SCOPE = 'local:node-conversations';
const recordId = (conversation) => {
  const digest = node.crypto.hash('sha256', conversation);
  return ENTITY + '-' + digest;
};
const MAX_GENESIS = 4096;
const MAX_EVENT = 8192;
const MAX_EVENTS = 64;

const { fail } = lib.shared;

const isFailure = (value) => value instanceof DomainError;

const isText = (value, max) => typeof value === 'string' && value.length <= max;

const isChain = (chain) => {
  const { genesis, events } = chain ?? {};
  if (!isText(genesis, MAX_GENESIS)) return false;
  const isList = Array.isArray(events) && events.length <= MAX_EVENTS;
  return isList && events.every((item) => isText(item, MAX_EVENT));
};

({
  errors: {
    'auth/required': 'Authentication is required',
    'auth/denied': 'Permission denied',
    'auth/revoked': 'Device is revoked',
    'conversation/invalid': 'Conversation record is not valid',
    'conversation/forbidden': 'Record is not from this device',
    'conversation/unknown': 'Conversation is unknown',
    'conversation/exists': 'Conversation already exists',
    'conversation/quota': 'Too many conversations',
    'protected/invalid': 'Invalid request',
    'protected/rate': 'Too many requests',
  },

  table: new Map(),
  byUser: new Map(),
  proofs: new Map(),
  loading: null,
  tail: Promise.resolve(),
  clock: 0,

  lib() {
    return domain.protected.library();
  },

  reset() {
    const self = domain.conversation;
    self.table.clear();
    self.byUser.clear();
    self.proofs.clear();
    self.loading = null;
    self.clock = 0;
  },

  load() {
    const self = domain.conversation;
    self.loading ??= self.read().catch((error) => {
      self.reset();
      throw error;
    });
    return self.loading;
  },

  validRecord(record, data) {
    if (
      record.scope !== SCOPE ||
      record.deleted ||
      !/^conversation-evidence-[0-9a-f]{64}$/.test(record.id)
    ) {
      return false;
    }
    if (Object.keys(data).length === 0) return true;
    const {
      conversation,
      request,
      accept,
      requestProof,
      acceptProof,
      created,
    } = data;
    const { ids, record: codec } = domain.conversation.lib();
    if (
      !ids.isConversationId(conversation) ||
      record.id !== recordId(conversation) ||
      !Number.isSafeInteger(created) ||
      created <= 0 ||
      !isChain(requestProof)
    ) {
      return false;
    }
    try {
      const ask = codec.readRecord(request, 'request');
      if (ask.conversation !== conversation) return false;
      if (accept === undefined) return Object.keys(data).length === 4;
      const answer = codec.readRecord(accept, 'accept');
      return (
        Object.keys(data).length === 6 &&
        isChain(acceptProof) &&
        answer.conversation === conversation &&
        answer.userId === ask.peer &&
        answer.peer === ask.userId
      );
    } catch {
      return false;
    }
  },

  async read() {
    const self = domain.conversation;
    for await (const record of db.globalstorage.products.scan(ENTITY, SCOPE)) {
      if (!self.validRecord(record, record.data)) {
        throw fail('conversation/invalid');
      }
      self.index(record.data);
    }
  },

  index(data) {
    const self = domain.conversation;
    const {
      conversation,
      request,
      accept = null,
      requestProof,
      acceptProof,
      created,
    } = data;
    const body = self.lib().record.readRecord(request, 'request');
    const entry = {
      conversation,
      request,
      accept,
      from: body.userId,
      to: body.peer,
      created,
    };
    self.table.set(conversation, entry);
    self.clock = Math.max(self.clock, created);
    for (const userId of [entry.from, entry.to]) {
      const set = self.byUser.get(userId) ?? new Set();
      set.add(conversation);
      self.byUser.set(userId, set);
    }
    self.proofs.set(`${conversation}/${entry.from}`, requestProof);
    if (acceptProof) {
      self.proofs.set(`${conversation}/${entry.to}`, acceptProof);
    }
  },

  remove(conversation) {
    const self = domain.conversation;
    const entry = self.table.get(conversation);
    if (entry === undefined) return;
    self.table.delete(conversation);
    for (const userId of [entry.from, entry.to]) {
      const conversations = self.byUser.get(userId);
      conversations?.delete(conversation);
      if (conversations?.size === 0) self.byUser.delete(userId);
      self.proofs.delete(`${conversation}/${userId}`);
    }
  },

  serial(task) {
    const self = domain.conversation;
    const next = self.tail.then(task, task);
    self.tail = next.catch(() => {});
    return next;
  },

  async update(conversation, fields, lease) {
    const scope = SCOPE;
    const entity = ENTITY;
    const id = recordId(conversation);
    await lease.check();
    const { products, storage, productId } = db.globalstorage;
    const target = productId(entity, scope, id);
    const { signal } = lease;
    const session = await storage.edit(target, { entity, scope, signal });
    const options = { signal, sync: 'local', edit: session.session };
    try {
      if (fields === null) return await storage.delete(target, options);
      const previous = await products.read(id, { entity, scope });
      const next = { ...previous?.data, ...fields };
      if (!domain.conversation.validRecord({ entity, scope, id }, next)) {
        throw fail('conversation/invalid');
      }
      return await products.set(entity, scope, id, next, options);
    } catch (error) {
      const isGone =
        error?.code === 'ECONFLICT' &&
        error.message === 'Edit base is no longer available';
      throw isGone ? fail('conversation/invalid') : error;
    } finally {
      await session.release().catch(() => {});
    }
  },

  lease(client, principal, conversation) {
    const check = async () => {
      const scope = { class: 'direct', conversation };
      const current = await domain.auth.require(client, 'send-message', scope);
      if (isFailure(current)) throw current;
      if (current.sessionId !== principal.sessionId) {
        throw fail('auth/required');
      }
    };
    const signal = domain.auth.permissionSignal(
      client,
      principal.sessionId,
      principal.currentHead,
    );
    return { check, signal };
  },

  established(conversation) {
    const entry = domain.conversation.table.get(conversation);
    return entry !== undefined && entry.accept !== null;
  },

  involves(conversation, userId) {
    const entry = domain.conversation.table.get(conversation);
    return entry !== undefined && [entry.from, entry.to].includes(userId);
  },

  shares(userId, other) {
    const { table, byUser } = domain.conversation;
    for (const conversation of byUser.get(userId) ?? []) {
      const { from, to } = table.get(conversation);
      if (from === other || to === other) return true;
    }
    return false;
  },

  peersOf(userId) {
    const { table, byUser } = domain.conversation;
    const found = new Set();
    for (const conversation of byUser.get(userId) ?? []) {
      const { from, to } = table.get(conversation);
      found.add(from === userId ? to : from);
    }
    return found;
  },

  async membership(userId) {
    const self = domain.conversation;
    const { cache } = domain.auth.shared();
    const known = await cache.get(userId);
    if (known !== null) return known;
    const { proof } = self.lib();
    for (const conversation of self.byUser.get(userId) ?? []) {
      const chain = self.proofs.get(`${conversation}/${userId}`);
      if (chain === undefined) continue;
      const learned = await proof.learnChain(cache, chain);
      if (learned.userId === userId) return learned.store;
    }
    return null;
  },

  genesisOf(userId) {
    const self = domain.conversation;
    for (const conversation of self.byUser.get(userId) ?? []) {
      const chain = self.proofs.get(`${conversation}/${userId}`);
      if (chain !== undefined) return chain.genesis;
    }
    return null;
  },

  async chainOf(principal, chain) {
    if (!isChain(chain)) return fail('conversation/invalid');
    const { cache } = domain.auth.shared();
    const learned = await cache.learn(chain);
    const isMine = learned.userId === principal.userId;
    return isMine ? chain : fail('conversation/forbidden');
  },

  async open(client, args, kind) {
    const { record } = domain.conversation.lib();
    let body = null;
    try {
      body = record.readRecord(args?.text, kind);
    } catch (error) {
      return fail('conversation/invalid', error?.code);
    }
    const scope = { class: 'direct', conversation: body.conversation };
    const principal = await domain.auth.require(client, 'send-message', scope);
    if (isFailure(principal)) return principal;
    const isMine =
      body.userId === principal.userId && body.deviceId === principal.deviceId;
    if (!isMine) return fail('conversation/forbidden');
    domain.chain.touch(client, 1);
    await domain.conversation.load();
    const chain = await domain.conversation.chainOf(principal, args.proof);
    return isFailure(chain) ? chain : { principal, body, chain };
  },

  async verify(found, text, kind, request) {
    const { principal } = found;
    const { cache } = domain.auth.shared();
    const resolve = async (id) =>
      id === principal.userId ? cache.get(id) : null;
    try {
      const { record } = domain.conversation.lib();
      return await record.verifyRecord({ text, kind, resolve, request });
    } catch (error) {
      return fail('conversation/invalid', error?.code);
    }
  },

  pending(userId, role) {
    const { table, byUser } = domain.conversation;
    let count = 0;
    for (const conversation of byUser.get(userId) ?? []) {
      const entry = table.get(conversation);
      if (entry.accept === null && entry[role] === userId) count++;
    }
    return count;
  },

  isFull(from, to) {
    const { byUser } = domain.conversation;
    const limits = config.protected;
    const sizes = [from, to].map((id) => byUser.get(id)?.size ?? 0);
    const isCrowded = sizes.some((size) => size >= limits.conversations);
    const sent = domain.conversation.pending(from, 'from');
    const waiting = domain.conversation.pending(to, 'to');
    return isCrowded || sent >= limits.requests || waiting >= limits.requests;
  },

  notify(userId, name, data) {
    const members = domain.auth.sessions.get(userId);
    if (members === undefined) return;
    for (const client of [...members]) {
      try {
        client.emit(name, data);
      } catch {
        members.delete(client);
      }
    }
  },

  async request(client, args) {
    try {
      const self = domain.conversation;
      const found = await self.open(client, args, 'request');
      if (isFailure(found)) return found;
      const seen = await self.verify(found, args.text, 'request');
      if (isFailure(seen)) return seen;
      const lease = self.lease(client, found.principal, seen.conversation);
      return await self.serial(() =>
        self.storeRequest(seen, found.chain, lease),
      );
    } catch (error) {
      return isFailure(error) ? error : fail('conversation/invalid');
    }
  },

  async storeRequest(seen, chain, lease) {
    const self = domain.conversation;
    const { conversation, userId, peer, text } = seen;
    const known = self.table.get(conversation);
    if (known !== undefined) {
      const isSame = known.request === text;
      return isSame ? { status: 'duplicate' } : fail('conversation/exists');
    }
    if (self.isFull(userId, peer)) return fail('conversation/quota');
    const created = Math.max(Date.now(), self.clock + 1);
    const fields = {
      conversation,
      request: text,
      requestProof: chain,
      created,
    };
    await self.update(conversation, fields, lease);
    self.index(fields);
    const data = { conversation, kind: 'request' };
    for (const id of [peer, userId]) {
      self.notify(id, 'protected/conversation', data);
    }
    return { status: 'stored' };
  },

  async accept(client, args) {
    try {
      const self = domain.conversation;
      const found = await self.open(client, args, 'accept');
      if (isFailure(found)) return found;
      const entry = self.table.get(found.body.conversation);
      const isTarget = entry?.to === found.principal.userId;
      if (!isTarget) return fail('conversation/unknown');
      const { operation } = self.lib();
      const digest = await operation.digestOf(entry.request);
      const request = { digest, userId: entry.from, peer: entry.to };
      const seen = await self.verify(found, args.text, 'accept', request);
      if (isFailure(seen)) return seen;
      const lease = self.lease(client, found.principal, seen.conversation);
      return await self.serial(() =>
        self.storeAccept(entry, seen, found.chain, lease),
      );
    } catch (error) {
      return isFailure(error) ? error : fail('conversation/invalid');
    }
  },

  async storeAccept(entry, seen, chain, lease) {
    const self = domain.conversation;
    const { conversation, userId, text } = seen;
    if (self.table.get(conversation) !== entry) {
      return fail('conversation/unknown');
    }
    if (entry.accept !== null) {
      const isSame = entry.accept === text;
      return isSame ? { status: 'duplicate' } : fail('conversation/exists');
    }
    const fields = { accept: text, acceptProof: chain };
    await self.update(conversation, fields, lease);
    entry.accept = text;
    self.proofs.set(`${conversation}/${userId}`, chain);
    const data = { conversation, kind: 'accept' };
    for (const id of [entry.from, userId]) {
      self.notify(id, 'protected/conversation', data);
    }
    return { status: 'stored' };
  },

  async admit(client, args) {
    const self = domain.conversation;
    try {
      const { request, accept, from, to } = args ?? {};
      if (!isChain(from) || !isChain(to)) return fail('conversation/invalid');
      const { record } = self.lib();
      const body = record.readRecord(request, 'request');
      const answer = record.readRecord(accept, 'accept');
      const { conversation, userId, peer } = body;
      if (
        answer.conversation !== conversation ||
        answer.userId !== peer ||
        answer.peer !== userId
      ) {
        return fail('conversation/invalid');
      }
      const scope = { class: 'direct', conversation };
      const principal = await domain.auth.require(
        client,
        'send-message',
        scope,
      );
      if (isFailure(principal)) return principal;
      if (principal.userId !== userId && principal.userId !== peer) {
        return fail('conversation/forbidden');
      }
      domain.chain.touch(client, 1);
      const lease = self.lease(client, principal, conversation);
      await self.load();
      const known = self.table.get(conversation);
      if (known?.request === request && known.accept === accept) {
        await lease.check();
        return { status: 'duplicate' };
      }
      const { cache } = domain.auth.shared();
      const initiator = await cache.learn(from);
      const recipient = await cache.learn(to);
      if (initiator.userId !== userId || recipient.userId !== peer) {
        return fail('conversation/invalid');
      }
      const resolve = (id) => cache.get(id);
      const verified = await record.verifyRecord({
        text: request,
        kind: 'request',
        resolve,
      });
      await record.verifyRecord({
        text: accept,
        kind: 'accept',
        resolve,
        request: verified,
      });
      return await self.serial(async () => {
        await lease.check();
        const previous = self.table.get(conversation);
        if (
          previous &&
          (previous.request !== request ||
            (previous.accept !== null && previous.accept !== accept))
        ) {
          return fail('conversation/exists');
        }
        if (previous?.accept === accept) return { status: 'duplicate' };
        if (!previous && self.isFull(userId, peer)) {
          return fail('conversation/quota');
        }
        const created =
          previous?.created ?? Math.max(Date.now(), self.clock + 1);
        const fields = {
          conversation,
          request,
          accept,
          requestProof: from,
          acceptProof: to,
          created,
        };
        await self.update(conversation, fields, lease);
        self.index(fields);
        for (const id of [userId, peer]) {
          self.notify(id, 'protected/conversation', {
            conversation,
            kind: 'accept',
          });
        }
        return { status: 'stored' };
      });
    } catch (error) {
      return isFailure(error) ? error : fail('conversation/invalid');
    }
  },

  async drop(client, args) {
    try {
      const self = domain.conversation;
      const principal = domain.auth.principal(client);
      if (principal === null) return fail('auth/required');
      domain.chain.touch(client, 1);
      await self.load();
      const { conversation } = args ?? {};
      const entry = self.table.get(conversation);
      const isMine = self.involves(conversation, principal.userId);
      if (!isMine) return fail('conversation/unknown');
      if (entry.accept !== null) return fail('conversation/exists');
      return await self.serial(async () => {
        if (self.table.get(conversation) !== entry) {
          return fail('conversation/unknown');
        }
        if (entry.accept !== null) return fail('conversation/exists');
        const signal = domain.auth.permissionSignal(
          client,
          principal.sessionId,
          principal.currentHead,
        );
        await self.update(conversation, null, {
          signal,
          check() {
            const current = domain.auth.principal(client);
            if (current?.sessionId !== principal.sessionId) {
              throw fail('auth/required');
            }
          },
        });
        self.remove(conversation);
        const data = { conversation, kind: 'drop' };
        for (const id of [entry.from, entry.to]) {
          self.notify(id, 'protected/conversation', data);
        }
        return { status: 'dropped' };
      });
    } catch (error) {
      return isFailure(error) ? error : fail('conversation/invalid');
    }
  },

  async list(client, args) {
    try {
      const self = domain.conversation;
      const found = await domain.chain.open(client);
      if (isFailure(found)) return found;
      domain.chain.touch(client, 1);
      await self.load();
      const { userId } = found.principal;
      const { after = 0 } = args ?? {};
      if (!Number.isSafeInteger(after) || after < 0) {
        return fail('protected/invalid');
      }
      const mine = self.byUser.get(userId) ?? [];
      const created = (id) => self.table.get(id).created;
      const all = [...mine].sort(
        (left, right) => created(left) - created(right),
      );
      const page = all.slice(after, after + config.protected.conversationPage);
      const items = page.map((conversation) => {
        const { request, accept } = self.table.get(conversation);
        return { conversation, request, accept };
      });
      return { items, total: all.length };
    } catch (error) {
      return isFailure(error) ? error : fail('conversation/invalid');
    }
  },
});
