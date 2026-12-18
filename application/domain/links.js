const ENTITY = 'file-link';
const SCOPE = 'local:file-links';
const LOCAL = { sync: 'local' };
const HASH = /^[\w-]{43}$/;
const DIGEST = /^[0-9a-f]{64}$/;
const MAX_LINKS = 512;
const PAGE = 256;
const GUESTS = 'guests';

const { fail } = lib.shared;

const isFailure = (value) => value instanceof DomainError;
const isHash = (value) => typeof value === 'string' && HASH.test(value);
const isDigest = (value) => typeof value === 'string' && DIGEST.test(value);
const isOperation = (value) =>
  typeof value === 'string' && value.length > 0 && value.length <= 128;
const viewOf = ({ hash, digest, operation, created }) => ({
  hash,
  digest,
  operation,
  created,
});

// A file of the own personal list given by link: the node keeps the hash
// of the token, and reads by the token while the entry holds the file
({
  errors: {
    'auth/required': 'Authentication is required',
    'auth/denied': 'Permission denied',
    'auth/revoked': 'Device is revoked',
    'admission/required': 'This node does not serve this account',
    'chats/rate': 'Too many requests',
    'blob/busy': 'The node is busy with other files, repeat later',
    'files/invalid': 'Invalid request',
    'files/missing': 'The personal list does not hold this file',
    'files/limit': 'Too many links',
    'files/unknown': 'No such file by this link',
  },

  // The rate of the account, or of the address for a reader without one;
  // asked before anything is read
  limit(client) {
    const principal = domain.auth.principal(client);
    const key = principal?.userId ?? `${GUESTS}:${client.source ?? ''}`;
    return domain.chats.limit(key, 1);
  },

  hashOf(token) {
    const bytes = Buffer.from(token, 'base64url');
    return node.crypto.hash('sha256', bytes, 'base64url');
  },

  async recordOf(hash) {
    const { products } = db.globalstorage;
    const record = await products.read(hash, { entity: ENTITY, scope: SCOPE });
    return record?.data ?? null;
  },

  // The entry of the owner's personal list that names the digest
  async holds(userId, operation, digest) {
    const scope = `personal:${userId}`;
    const chat = domain.chats.chatOf(scope);
    const entry = await domain.chats.logOf(scope).find(operation);
    if (entry === null || entry.erased) return false;
    const parsed = domain.chats.readStored(chat, entry).entry;
    if (!parsed?.header.blobs.includes(digest)) return false;
    const slot = await domain.personal.nameFor({ chat }, parsed.header.name);
    return slot.data?.seq === entry.seq;
  },

  // The link of a token while its entry holds the file, or null
  async linkOf(token) {
    const self = domain.links;
    if (!isHash(token)) return null;
    const link = await self.recordOf(self.hashOf(token));
    if (link === null) return null;
    const { userId, operation, digest } = link;
    const held = await self.holds(userId, operation, digest);
    return held ? link : null;
  },

  // The bytes a token reads: the linked digest or a file the owner
  // uploaded under its operation; null for any other case alike
  async found(token, id) {
    const link = await domain.links.linkOf(token);
    if (link === null || !isDigest(id)) return null;
    const scope = `personal:${link.userId}`;
    return domain.blobs.readable(scope, id, link.operation);
  },

  async link(client, args) {
    const self = domain.links;
    try {
      const { digest, operation, hash } = args ?? {};
      const isArgs = isDigest(digest) && isOperation(operation);
      if (!isArgs || !isHash(hash)) return fail('files/invalid');
      const principal = await domain.auth.require(client, 'write');
      if (isFailure(principal)) return principal;
      const { userId } = principal;
      const limited = domain.chats.limit(userId, 1);
      if (limited) return limited;
      return await domain.chats.serial(`personal:${userId}`, () =>
        self.store(client, principal, args),
      );
    } catch (error) {
      return lib.shared.recover(error, 'files/invalid');
    }
  },

  async store(client, principal, { digest, operation, hash }) {
    const self = domain.links;
    const { userId } = principal;
    const known = await self.recordOf(hash);
    if (known !== null) {
      const isSame =
        known.userId === userId &&
        known.digest === digest &&
        known.operation === operation;
      if (!isSame) return fail('files/invalid');
    }
    const held = await self.holds(userId, operation, digest);
    if (!held) return fail('files/missing');
    if (known) return viewOf(known);
    const page = await self.page(userId, '', MAX_LINKS);
    if (page.length >= MAX_LINKS) return fail('files/limit');
    if (!domain.auth.isSignedIn(client, principal)) {
      return fail('auth/required');
    }
    const created = Date.now();
    const account = `${userId} ${hash}`;
    const use = `${userId} ${operation}`;
    const data = { hash, userId, operation, digest, created, account, use };
    await db.globalstorage.products.set(ENTITY, SCOPE, hash, data, LOCAL);
    return viewOf(data);
  },

  async page(userId, after, limit) {
    const { storage, productRecord } = db.globalstorage;
    const bounds = { gt: `${userId} ${after}`, lt: `${userId}!` };
    const where = { account: bounds };
    const query = { entity: ENTITY, scope: SCOPE, where, sort: 'account' };
    const { items } = await storage.query({ ...query, limit });
    return items.map((item) => productRecord(item).data);
  },

  async links(client, args) {
    const self = domain.links;
    try {
      const { after = '', limit = PAGE } = args ?? {};
      const isAfter = after === '' || isHash(after);
      const isLimit = Number.isSafeInteger(limit) && limit > 0;
      if (!isAfter || !isLimit || limit > PAGE) return fail('files/invalid');
      const principal = domain.auth.principal(client);
      if (principal === null) return fail('auth/required');
      const found = await self.page(principal.userId, after, limit);
      const links = found.map(viewOf);
      const next = links.length === limit ? links.at(-1).hash : null;
      return { links, next };
    } catch (error) {
      return lib.shared.recover(error, 'files/invalid');
    }
  },

  async unlink(client, args) {
    const self = domain.links;
    try {
      const { hash } = args ?? {};
      if (!isHash(hash)) return fail('files/invalid');
      const principal = domain.auth.principal(client);
      if (principal === null) return fail('auth/required');
      const { userId } = principal;
      return await domain.chats.serial(`personal:${userId}`, async () => {
        const known = await self.recordOf(hash);
        if (!domain.auth.isSignedIn(client, principal)) {
          return fail('auth/required');
        }
        if (known?.userId === userId) await self.drop(hash);
        return true;
      });
    } catch (error) {
      return lib.shared.recover(error, 'files/invalid');
    }
  },

  async drop(hash) {
    await domain.chats.drop(ENTITY, SCOPE, hash);
    domain.video.unlinked(hash);
  },

  // The links of an erased entry of the personal list
  async forget(userId, operation) {
    const self = domain.links;
    const { storage, productRecord } = db.globalstorage;
    const where = { use: `${userId} ${operation}` };
    const query = { entity: ENTITY, scope: SCOPE, where, limit: PAGE };
    for (;;) {
      const { items } = await storage.query(query);
      for (const item of items) await self.drop(productRecord(item).data.hash);
      if (items.length < PAGE) return;
    }
  },

  // A read grant for one file by a token; readers without an account
  // hold places by their address, together as many as one account
  async linked(client, args, signal) {
    const self = domain.links;
    try {
      const limited = self.limit(client);
      if (limited) return limited;
      const { token, id } = args ?? {};
      const binary = await self.found(token, id);
      if (binary === null) return fail('files/unknown');
      const principal = domain.auth.principal(client);
      const check = async (candidate) => {
        const still = await self.found(token, id);
        return still !== null && domain.blobs.isSame(still, candidate);
      };
      const resource = (right, candidate) =>
        right === 'read' && check(candidate);
      const holder = principal?.userId ?? domain.blobs.anonymous(client.source);
      const lease = { principal, holder, call: signal ?? null };
      const options = { resource };
      return await domain.blobs.grant(client, lease, binary, 'read', options);
    } catch (error) {
      return lib.shared.recover(error, 'files/unknown');
    }
  },
});
