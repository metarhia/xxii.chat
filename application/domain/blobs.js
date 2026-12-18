const ENTITY = 'blob-ref';
const BLOB = /^[0-9a-f]{64}$/;
const CHUNKS_BYTES = 16 * 1024 * 1024;
const STREAM_BYTES = 2 * 1024 * 1024;
const REF_PAGE = 64;
const PARTS_PAGE = 1000;
const STALE_PAGE = 64;
const ROUNDS = 64;
const MAX_COPY = 512;
const COPY_COST = 64;
const LOCAL = { sync: 'local' };
const ANONYMOUS = 'guests';
const EMPTY_HOLD = Object.freeze({ count: 0, bytes: 0 });

const groupOf = (holder) =>
  holder.startsWith(`${ANONYMOUS}:`) ? ANONYMOUS : null;
// A guest learns only that the node is full, busy or done with the entry
const SHOWN = ['blob/busy', 'blob/sent', 'chats/disk', 'chats/rate'];

const fail = (code) => new DomainError(code);
const isFailure = (value) => value instanceof DomainError;
const isGuest = (client) => Boolean(domain.auth.states.get(client)?.guest);
const guestAnswer = (answer) => {
  const isHidden = isFailure(answer) && !SHOWN.includes(answer.code);
  return isHidden ? fail('guest/unavailable') : answer;
};
const isId = (id) => typeof id === 'string' && BLOB.test(id);
const isOperation = (value) =>
  typeof value === 'string' && value.length > 0 && value.length <= 128;

// Bytes once by their hash for every chat; each use is a ref of its own
const NAMESPACE = 'files';
const refId = (userId, operation, digest) => `${userId}/${operation}/${digest}`;
const binaryOf = (digest, size) => {
  const ref = { namespace: NAMESPACE, hash: 'sha256', digest };
  return size === undefined ? ref : { ...ref, size };
};

// GlobalStorage keeps up to 16 MiB of chunks of a transfer in memory,
// Metacom up to 2 MiB of its stream
const costOf = (size) =>
  Math.min(size, CHUNKS_BYTES) + Math.min(size, STREAM_BYTES);

const sameReference = (left, right) =>
  left.namespace === right.namespace &&
  left.hash === right.hash &&
  left.digest === right.digest &&
  left.size === right.size;

const isStored = (data) => db.globalstorage.storage.binary.has(data.binary);

const draftOf = async (scope, parts, stored) => {
  const { draftKey } = lib.shared.load('binary-io.js');
  const options = { namespace: NAMESPACE };
  const key = await draftKey(scope, parts, options);
  if (!stored) return key;
  const { binary } = db.globalstorage.storage;
  try {
    const draft = await binary.open({ ...key, existing: true, recover: false });
    await draft.close();
    return key;
  } catch (error) {
    if (error.code !== 'ENOTFOUND') throw error;
    return draftKey(scope, [...parts, 'copy'], options);
  }
};

const codedFailure = (code, message) =>
  Object.assign(new Error(message), { code });

({
  errors: {
    'auth/required': 'Authentication is required',
    'auth/denied': 'Permission denied',
    'auth/revoked': 'Device is revoked',
    'admission/required': 'This node does not serve this account',
    'chats/forbidden': 'Not a chat of this account',
    'chats/unknown': 'No such chat',
    'chats/disk': 'The node is short of disk space',
    'chats/rate': 'Too many requests',
    'blob/busy': 'The node is busy with other files, repeat later',
    'blob/sent': 'The entry of this operation is already in the chat',
    'protected/size': 'Request is too large',
    'protected/invalid': 'Invalid request',
    'protected/missing': 'Blob is not stored',
    'protected/record': 'Blob does not match its id',
    'guest/unavailable': 'Guest access is unavailable',
  },

  used: { count: 0, bytes: 0 },
  tails: new Map(),
  held: new Map(),
  tokens: new Set(),
  waiting: new Map(),
  queued: 0,

  // A chat or the own personal list, by `domain.chats.access`
  async authorize(client, text, mode) {
    const chat = domain.chats.chatOf(text);
    if (chat === null) return fail('chats/unknown');
    const right = mode === 'write' ? 'write' : 'read';
    const found = await domain.chats.access(client, chat, right);
    if (isFailure(found)) return found;
    return { scope: chat.scope, principal: found.principal };
  },

  // Refs change in the chat's queue, so a ref and its entry never cross
  serial(scope, task) {
    return domain.chats.serial(scope, task);
  },

  // Uses of one digest lie in several chats: a new ref and the removal of
  // the bytes with the last one wait for each other
  byDigest(digest, task) {
    const { tails } = domain.blobs;
    const previous = tails.get(digest) ?? Promise.resolve();
    const current = previous.then(task);
    const tail = current.catch(() => {});
    tails.set(digest, tail);
    tail.then(() => {
      if (tails.get(digest) === tail) tails.delete(digest);
    });
    return current;
  },

  async refOf(scope, userId, operation, digest) {
    const { products } = db.globalstorage;
    const id = refId(userId, operation, digest);
    const record = await products.read(id, { entity: ENTITY, scope });
    const data = record?.data;
    const isRef =
      data?.userId === userId &&
      data.operation === operation &&
      data.digest === digest;
    return isRef ? record : null;
  },

  // The author of the entry with this operation while the chat's list
  // holds it with files: the index of operations that finds duplicates.
  // Refs of an entry without files go with the sweep
  async sourceOf(scope, operation) {
    const entry = await domain.chats.logOf(scope).find(operation);
    if (entry === null || entry.erased) return null;
    const chat = domain.chats.chatOf(scope);
    const header = domain.chats.readStored(chat, entry).entry?.header;
    const isFiled = header?.blobs.length > 0;
    return isFiled ? { author: header.userId, seq: entry.seq } : null;
  },

  async authorOf(scope, operation) {
    const source = await domain.blobs.sourceOf(scope, operation);
    return source?.author ?? null;
  },

  async isSent(scope, operation) {
    const entry = await domain.chats.logOf(scope).find(operation);
    return entry !== null;
  },

  // A file is read through the entry that holds it: the ref its author
  // proved for that entry; an unfinished one opens no bytes stored for
  // another entry
  // `reader` names the account in a closed chat: it reads the files of
  // entries from its joining, as its devices do
  async readable(scope, digest, operation, reader = '') {
    const service = domain.blobs;
    if (!isOperation(operation)) return null;
    const source = await service.sourceOf(scope, operation);
    if (source === null) return null;
    const isEarly = await service.isEarly(scope, reader, source.seq);
    if (isEarly) return null;
    const ref = await service.refOf(scope, source.author, operation, digest);
    return ref?.data.proven === true ? ref.data.binary : null;
  },

  async isEarly(scope, reader, seq) {
    if (reader === '') return false;
    const chat = domain.chats.chatOf(scope);
    const isRoster = chat?.kind === 'chat';
    if (!isRoster || chat.mode !== 'closed') return false;
    const member = await domain.chats.memberOf(scope, reader);
    return member === null || seq < member.since;
  },

  async transfer(client, args, signal) {
    const { mode, operation, id, token } = args ?? {};
    const service = domain.blobs;
    if (mode === 'release') return service.release(client, token);
    if (isGuest(client)) return service.visit(client, args, signal);
    const isWrite = mode === 'write' && isOperation(operation);
    if (!(mode === 'read' || isWrite) || !isId(id)) {
      return fail('protected/invalid');
    }
    try {
      const lease = await service.authorize(client, args.chat, mode);
      if (isFailure(lease)) return lease;
      lease.call = signal ?? null;
      const limited = domain.chats.limit(lease.principal.userId, 1);
      if (limited) return limited;
      if (mode === 'read') {
        return await service.reading(client, lease, id, operation);
      }
      const { userId } = lease.principal;
      lease.check = async () => {
        const current = await service.authorize(client, args.chat, 'write');
        return !isFailure(current) && current.principal.userId === userId;
      };
      return await service.writing(client, lease, args);
    } catch (error) {
      return lib.shared.recover(error, 'protected/invalid');
    }
  },

  // A guest writes the files of its own signed entries in its chat on
  // its connection and session, and reads nothing
  async visit(client, args, signal) {
    const service = domain.blobs;
    const { mode, chat, operation, id } = args ?? {};
    const session = domain.guests.access(client, 'blob/transfer', chat);
    const isWrite = mode === 'write' && isOperation(operation) && isId(id);
    if (session === null || !isWrite) return fail('guest/unavailable');
    const { userId, sessionId } = session;
    const check = () =>
      domain.guests.access(client, 'blob/transfer', chat, sessionId) !== null;
    const call = signal ?? null;
    const principal = session;
    const lease = { scope: chat, principal, guest: session, call, check };
    try {
      const limited = domain.chats.limit(userId, 1);
      if (limited) return limited;
      const answer = await service.writing(client, lease, args);
      return guestAnswer(answer);
    } catch (error) {
      return guestAnswer(lib.shared.recover(error, 'guest/unavailable'));
    }
  },

  // Giving a place back asks no right: a token of the files of this
  // client is enough
  release(client, token) {
    const { permissions } = db.globalstorage;
    if (!domain.blobs.tokens.has(token)) return false;
    try {
      permissions.use(token, { client });
    } catch {
      return false;
    }
    return permissions.revoke(token);
  },

  async reading(client, lease, id, operation) {
    const service = domain.blobs;
    const { scope } = lease;
    const reader = lease.principal.userId;
    const binary = await service.readable(scope, id, operation, reader);
    if (binary === null) return fail('protected/missing');
    const { storage } = db.globalstorage;
    const isStored = await storage.binary.has(binary);
    if (!isStored) return fail('protected/missing');
    const check = async (candidate) => {
      if (!sameReference(candidate, binary)) return false;
      const current = await service.authorize(client, scope, 'read');
      if (isFailure(current)) return false;
      const { userId } = current.principal;
      const still = await service.readable(scope, id, operation, userId);
      return still !== null && sameReference(still, binary);
    };
    const resource = (right, candidate) => right === 'read' && check(candidate);
    return service.grant(client, lease, binary, 'read', { resource });
  },

  // The ref is written before the answer, in the chat's queue: bytes that
  // are there stay, and a file that never comes is swept with its ref.
  // With the signed entry `op` the ref is its author's; a guest always
  // brings it. `lease.check` repeats the right on each range, at the
  // finish and in the queue before the ref is proven
  async writing(client, lease, args) {
    const { operation, id, reference, op } = args;
    const { hash, digest, size } = reference ?? {};
    const isSize = Number.isSafeInteger(size) && size > 0;
    if (hash !== 'sha256' || digest !== id || !isSize) {
      return fail('protected/invalid');
    }
    if (size > config.blobs.bytes) return fail('protected/size');
    const service = domain.blobs;
    const { scope, principal, check } = lease;
    const isSigned = op !== undefined || Boolean(lease.guest);
    const header = isSigned ? await service.signed(lease, args) : null;
    if (isSigned && header === null) return fail('protected/invalid');
    const short = await domain.chats.reserve();
    if (short) return short;
    const userId = header?.userId ?? principal.userId;
    const binary = binaryOf(id, size);
    const present = await service.serial(scope, () =>
      service.byDigest(id, async () => {
        const isAllowed = await check();
        if (!isAllowed) return fail('chats/forbidden');
        return service.staging(scope, operation, binary, userId, header);
      }),
    );
    if (isFailure(present)) return present;
    if (present.duplicate) return { status: 'duplicate' };
    const allowed = (candidate) =>
      sameReference(candidate, binary) ? check() : false;
    const resource = (right, candidate) =>
      right === 'write' && allowed(candidate);
    const publishedBinary = async (candidate) => {
      const isAllowed = await allowed(candidate);
      if (!isAllowed) throw codedFailure('EACCESS', 'Access denied');
      await service.stage(scope, operation, candidate, userId, check);
    };
    const options = { resource, verifyBinary: allowed, publishedBinary };
    const parts = [principal.userId, principal.deviceId, operation, id, size];
    lease.draft = await draftOf(scope, parts, present.stored);
    return service.grant(client, lease, binary, 'write', options);
  },

  // The entry that names the file: its scope, operation and signature by
  // a present full device. A guest brings its own entries, a local person
  // also those of the contact of its direct chat
  async signed(lease, { op, chat, operation }) {
    const { readEntry, verifyListEntry } = domain.chats.library().entry;
    try {
      const parsed = readEntry(op);
      const { header } = parsed;
      if (header.scope !== chat || header.opId !== operation) return null;
      const account = await domain.blobs.signerOf(lease, header.userId);
      if (account === null) return null;
      await verifyListEntry(parsed, account);
      return header;
    } catch {
      return null;
    }
  },

  async signerOf({ scope, principal, guest }, userId) {
    if (guest) return userId === guest.userId ? guest.record : null;
    const chat = domain.chats.chatOf(scope);
    const isOwn = userId === principal.userId;
    const isContact =
      chat.kind === 'direct' && domain.conversation.involves(chat.id, userId);
    if (!isOwn && !isContact) return null;
    return domain.chats.account(chat, userId);
  },

  isSame(left, right) {
    return sameReference(left, right);
  },

  // `holder` is the account the transfer counts for; guests have one
  async grant(client, lease, binary, mode, options) {
    const service = domain.blobs;
    const { principal } = lease;
    const userId = lease.holder ?? principal.userId;
    const cost = costOf(binary.size);
    const isPlaced = await service.acquire(userId, cost, lease.call);
    if (!isPlaced) return fail('blob/busy');
    const free = () => service.free(userId, cost);
    try {
      const timeout = AbortSignal.timeout(config.blobs.timeout);
      const signals = [timeout];
      if (principal) {
        const { sessionId } = principal;
        signals.push(domain.auth.permissionSignal(client, sessionId));
      }
      const signal = AbortSignal.any(signals);
      signal.throwIfAborted();
      const { permissions } = db.globalstorage;
      const ids = [`sha256-${binary.digest}`];
      const rule = { namespace: binary.namespace, ids, [mode]: true };
      const requireUpload = mode === 'write';
      const settings = { ...options, signal, client, requireUpload };
      const token = permissions.grant([rule], settings);
      const access = permissions.use(token, { client });
      service.tokens.add(token);
      if (lease.draft) {
        const name = `${binary.namespace}:${ids[0]}:${binary.size}`;
        access.uploads.set(name, lease.draft.id);
      }
      const done = () => {
        service.tokens.delete(token);
        free();
      };
      if (access.signal.aborted) done();
      else access.signal.addEventListener('abort', done, { once: true });
      return { token, reference: binary };
    } catch (error) {
      free();
      throw error;
    }
  },

  // Transfers by the memory and descriptors they hold; an account holds
  // at most a share of the memory, and others wait
  // Readers without an account: each address has its own places, and all
  // of them together as many as one account
  anonymous(source) {
    return `${ANONYMOUS}:${source ?? ''}`;
  },

  fits(userId, cost) {
    const { used, held } = domain.blobs;
    const limits = config.blobs;
    const group = groupOf(userId);
    const own = held.get(userId) ?? EMPTY_HOLD;
    const shared = held.get(group) ?? EMPTY_HOLD;
    const most = group === null ? limits.account : limits.address;
    const share = limits.memory * limits.share;
    return (
      used.count < limits.transfers &&
      used.bytes + cost <= limits.memory &&
      own.count < most &&
      own.bytes + cost <= share &&
      shared.count < limits.account &&
      shared.bytes + cost <= share
    );
  },

  take(userId, cost) {
    const { used, held } = domain.blobs;
    used.count++;
    used.bytes += cost;
    const group = groupOf(userId);
    for (const holder of group === null ? [userId] : [userId, group]) {
      const own = held.get(holder) ?? { count: 0, bytes: 0 };
      own.count++;
      own.bytes += cost;
      held.set(holder, own);
    }
  },

  // A waiter leaves when its call ends or after `blobs.wait`, below the
  // time-out of a call
  acquire(userId, cost, signal = null) {
    const service = domain.blobs;
    const queue = service.waiting.get(userId) ?? [];
    const isFull =
      queue.length >= config.blobs.queue ||
      service.queued >= config.blobs.transfers;
    if (isFull || signal?.aborted) return false;
    return new Promise((resolve) => {
      const waiter = {
        userId,
        cost,
        resolve,
        timer: null,
        signal,
        leave: null,
      };
      waiter.leave = () => {
        service.unqueue(waiter);
        resolve(false);
      };
      waiter.timer = setTimeout(waiter.leave, config.blobs.wait);
      signal?.addEventListener('abort', waiter.leave, { once: true });
      queue.push(waiter);
      service.waiting.set(userId, queue);
      service.queued++;
      service.dispatch();
    });
  },

  unqueue(waiter) {
    const service = domain.blobs;
    const queue = service.waiting.get(waiter.userId) ?? [];
    const at = queue.indexOf(waiter);
    if (at < 0) return;
    queue.splice(at, 1);
    if (queue.length === 0) service.waiting.delete(waiter.userId);
    service.queued--;
    clearTimeout(waiter.timer);
    waiter.signal?.removeEventListener('abort', waiter.leave);
  },

  // Places go round the accounts: one for each in a pass, and an account
  // that got one moves to the end
  dispatch() {
    const service = domain.blobs;
    const { waiting } = service;
    let isGiven = true;
    while (isGiven) {
      isGiven = false;
      for (const userId of [...waiting.keys()]) {
        const waiter = waiting.get(userId)[0];
        if (!service.fits(userId, waiter.cost)) continue;
        service.unqueue(waiter);
        service.take(userId, waiter.cost);
        waiter.resolve(true);
        const rest = waiting.get(userId);
        if (rest !== undefined) {
          waiting.delete(userId);
          waiting.set(userId, rest);
        }
        isGiven = true;
      }
    }
  },

  free(userId, cost) {
    const service = domain.blobs;
    const { used, held } = service;
    used.count--;
    used.bytes -= cost;
    const group = groupOf(userId);
    for (const holder of group === null ? [userId] : [userId, group]) {
      const own = held.get(holder);
      own.count--;
      own.bytes -= cost;
      if (own.count === 0) held.delete(holder);
    }
    service.dispatch();
  },

  // Bytes count for an account once its own upload or copy of them
  // finished; otherwise it uploads them, also when the node has them: the
  // answer does not tell
  async staging(scope, operation, binary, userId, header = null) {
    const service = domain.blobs;
    const isSent = await service.isSent(scope, operation);
    if (isSent) return fail('blob/sent');
    const { digest } = binary;
    const known = await service.refOf(scope, userId, operation, digest);
    if (known && !sameReference(known.data.binary, binary)) {
      return fail('protected/record');
    }
    if (!known && header !== null) {
      const hasRoom = await service.hasRoom(scope, header, digest);
      if (!hasRoom) return fail('protected/invalid');
    }
    const isStored = await db.globalstorage.storage.binary.has(binary);
    const isProven = known?.data.proven === true;
    await service.put(scope, operation, binary, userId, known);
    return { stored: isStored, duplicate: isStored && isProven };
  },

  // New refs of this account for files an entry it may read holds now;
  // one refusal for a source unknown, foreign or erased; nothing for a
  // guest
  async copy(client, args) {
    const service = domain.blobs;
    if (isGuest(client)) return fail('guest/unavailable');
    const { chat, operation, from, ids } = args ?? {};
    const isIds =
      Array.isArray(ids) &&
      ids.length > 0 &&
      ids.length <= MAX_COPY &&
      ids.every(isId) &&
      new Set(ids).size === ids.length;
    const isFrom =
      typeof from?.chat === 'string' && isOperation(from.operation);
    if (!isOperation(operation) || !isIds || !isFrom) {
      return fail('protected/invalid');
    }
    try {
      const lease = await service.authorize(client, chat, 'write');
      if (isFailure(lease)) return lease;
      const { scope, principal } = lease;
      const cost = Math.ceil(ids.length / COPY_COST);
      const limited = domain.chats.limit(principal.userId, cost);
      if (limited) return limited;
      const short = await domain.chats.reserve();
      if (short) return short;
      const source = await service.authorize(client, from.chat, 'read');
      if (isFailure(source)) return fail('protected/missing');
      const origin = { scope: source.scope, operation: from.operation };
      const target = { scope, operation, userId: principal.userId };
      return await service.serial(scope, () =>
        service.copying(origin, target, ids),
      );
    } catch (error) {
      return lib.shared.recover(error, 'protected/invalid');
    }
  },

  // Each ref in the queue of its digest, so it never crosses the removal
  // of the bytes with the last ref of the source
  async copying(origin, { scope, operation, userId }, ids) {
    const service = domain.blobs;
    const isSent = await service.isSent(scope, operation);
    if (isSent) return fail('blob/sent');
    const one = async (id) => {
      const { operation: from } = origin;
      const binary = await service.readable(origin.scope, id, from, userId);
      if (binary === null) return false;
      const known = await service.refOf(scope, userId, operation, id);
      const isOther = known && !sameReference(known.data.binary, binary);
      if (isOther) return false;
      await service.put(scope, operation, binary, userId, known, true);
      return true;
    };
    for (const id of ids) {
      const isCopied = await service.byDigest(id, () => one(id));
      if (!isCopied) return fail('protected/missing');
    }
    return true;
  },

  stage(scope, operation, binary, userId, check = null) {
    const service = domain.blobs;
    const { digest } = binary;
    const put = async () => {
      const isSent = await service.isSent(scope, operation);
      if (isSent) throw fail('blob/sent');
      const known = await service.refOf(scope, userId, operation, digest);
      const isAllowed = check === null ? true : await check();
      if (!isAllowed) throw codedFailure('EACCESS', 'Access denied');
      await service.put(scope, operation, binary, userId, known, true);
    };
    return service.serial(scope, () => service.byDigest(digest, put));
  },

  // A ref that waits for its entry counts its day from the last write;
  // `proven` once the account's own upload or copy finished
  async put(scope, operation, binary, userId, known, isProven = false) {
    if (known?.data.staged === 0) return;
    const { products } = db.globalstorage;
    const { digest } = binary;
    const data = known?.data ?? { chat: scope, operation, digest, binary };
    const proven = data.proven === true || isProven;
    const fields = { ...data, userId, staged: Date.now(), proven };
    const id = refId(userId, operation, digest);
    await products.set(ENTITY, scope, id, fields, LOCAL);
  },

  // What `chats/append` asks in the chat's queue before an entry with
  // files goes in: every file its header names and exactly `parts` files
  // in all proven by its author for this entry, their bytes here
  async staged(scope, header) {
    const service = domain.blobs;
    const { userId, opId, blobs, parts } = header;
    for (const digest of blobs) {
      const own = await service.refOf(scope, userId, opId, digest);
      if (own?.data.proven !== true) return false;
      const isHere = await isStored(own.data);
      if (!isHere) return false;
    }
    const where = { operation: opId, userId, proven: true };
    const count = await service.countOf(scope, where, isStored, parts);
    return count === parts;
  },

  // The chunks of a sealed file are named only in its manifest: beside the
  // files of its header an entry has room for `parts` less those
  async hasRoom(scope, { userId, opId, blobs, parts }, digest) {
    if (blobs.includes(digest)) return true;
    const room = parts - blobs.length;
    const where = { operation: opId, userId };
    const isOther = (data) => !blobs.includes(data.digest);
    const others = await domain.blobs.countOf(scope, where, isOther, room);
    return others < room;
  },

  // Refs that pass `test`, counted up to one past `limit`: the cost is
  // that of the entry's own parts
  async countOf(scope, where, test, limit) {
    const { storage, productRecord } = db.globalstorage;
    const query = { entity: ENTITY, scope, where, limit: PARTS_PAGE };
    let count = 0;
    let page = await storage.query(query);
    for (;;) {
      for (const item of page.items) {
        const isCounted = await test(productRecord(item).data);
        if (isCounted) count++;
      }
      if (page.cursor === null || count > limit) return count;
      page = await storage.query({ ...query, cursor: page.cursor });
    }
  },

  // One page of the refs of an erased entry, any account's, in the chat's
  // queue; true while more are left
  async dropPage(scope, operation) {
    const service = domain.blobs;
    const { storage, productRecord } = db.globalstorage;
    const where = { operation };
    const query = { entity: ENTITY, scope, where, limit: REF_PAGE };
    const { items } = await storage.query(query);
    for (const item of items) {
      const record = productRecord(item);
      await service.drop(scope, record);
      await service.collect(record.data.digest);
    }
    return items.length === REF_PAGE;
  },

  async settle(scope, id, before) {
    const service = domain.blobs;
    const { products } = db.globalstorage;
    const record = await products.read(id, { entity: ENTITY, scope });
    const data = record?.data;
    if (!data || data.staged === 0 || data.staged >= before) return;
    const author = await service.authorOf(scope, data.operation);
    if (author === data.userId && data.proven === true) {
      await products.set(ENTITY, scope, id, { ...data, staged: 0 }, LOCAL);
      return;
    }
    await service.drop(scope, record);
    await service.collect(data.digest);
  },

  async drop(scope, record) {
    const { storage } = db.globalstorage;
    const options = { entity: ENTITY, scope, revision: record.revision };
    await storage.evict(record.recordId, options);
  },

  // The bytes go with the last ref in any chat
  collect(digest) {
    return domain.blobs.byDigest(digest, async () => {
      const { storage } = db.globalstorage;
      const query = { entity: ENTITY, where: { digest }, limit: 1 };
      const { items } = await storage.query(query);
      if (items.length > 0) return;
      await storage.binary.remove(binaryOf(digest));
    });
  },

  // Refs staged a day ago: those the author proved for an entry that is
  // in are marked, so the sweep leaves them; the others go with their
  // last bytes, and drafts as old with them
  async sweep(before) {
    const service = domain.blobs;
    const { storage, productRecord } = db.globalstorage;
    const where = { staged: { gt: 0, lt: before } };
    const limit = STALE_PAGE;
    const query = { entity: ENTITY, where, sort: 'staged', limit };
    for (let round = 0; round < ROUNDS; round++) {
      const { items } = await storage.query(query);
      for (const item of items) {
        const { scope, id } = productRecord(item);
        await service.serial(scope, () => service.settle(scope, id, before));
      }
      if (items.length < STALE_PAGE) break;
    }
    const options = { references: [], draftsBefore: before };
    await storage.collectBinary(NAMESPACE, options).catch((error) => {
      console.error(error);
    });
  },
});
