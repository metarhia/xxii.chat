const HOSTED = /^hosted:(chat|feed):([a-z0-9-]{1,64})$/;
const CHECKSUM = /^[0-9a-f]{64}$/;
const PAGE = 64;
const MAX_PHOTO_SIZE = 64 * 1024;

const binaryNamespace = (scope) =>
  npm.globalstorage.digest('xxii:binary:namespace:1', scope);

const profilesOf = async (scopes) => {
  const { PROFILE_PHOTO } = db.globalstorage.chat;
  const result = new Map();
  for (const scope of scopes) {
    if (!HOSTED.test(scope)) continue;
    result.set(await binaryNamespace(scope), { scope, entity: 'file' });
    const namespace = await binaryNamespace(`profile-photo:${scope}`);
    result.set(namespace, { scope, entity: PROFILE_PHOTO });
  }
  return result;
};

const linkMatches = async (record, canRead) => {
  const { chat, products } = db.globalstorage;
  if (record.entity === chat.PROFILE_PHOTO) {
    return record.data.active === true && chat.isProfilePhotoReference(record);
  }
  const { data, scope } = record;
  const target = HOSTED.exec(scope);
  if (
    target === null ||
    data.chat !== target[2] ||
    data.fileId !== undefined ||
    typeof data.message !== 'string' ||
    data.size > chat.MAX_FILE_SIZE
  ) {
    return false;
  }
  const feed = target[1] === 'feed';
  const message = await products.read(data.message, {
    scope,
    entity: 'message',
  });
  const parent =
    !message && feed
      ? await products.read(data.message, { scope, entity: 'post' })
      : message;
  return (
    chat.isAttachmentParent(parent, data.chat, feed) &&
    !parent.data.deleted &&
    parent.data.author === data.author &&
    canRead(parent)
  );
};

const attachmentOf = async (profile, ref, allows) => {
  if (
    !profile ||
    !CHECKSUM.test(ref.digest) ||
    !Number.isSafeInteger(ref.size) ||
    ref.size < 1
  ) {
    return null;
  }
  const { scope, entity } = profile;
  const { storage, products } = db.globalstorage;
  let after = '';
  for (;;) {
    const page = await storage.query({
      entity,
      scope,
      where: {
        externalId: { gt: after },
        checksum: ref.digest,
        size: ref.size,
      },
      sort: 'externalId',
      limit: PAGE,
    });
    for (const item of page.items) {
      const id = item.data.externalId;
      const record = await products.read(id, { scope, entity });
      if (record?.revision !== item.revision) continue;
      const permitted = await allows(record);
      if (!permitted) continue;
      const linked = await linkMatches(record, allows.parent ?? allows);
      if (!linked) continue;
      const latest = await storage.readRecord(record.recordId);
      if (latest?.revision === record.revision) return record;
    }
    if (page.items.length < PAGE) return null;
    after = page.items.at(-1).data.externalId;
  }
};

const permits = (client, operation, writable) => {
  const peers = domain['node-peer'];
  const hosting = domain.hosting;
  const peer = peers.current(client);
  const read = (record) => {
    if (!peer) return hosting.canRead(client, record.id);
    if (peers.current(client) !== peer) return false;
    return hosting.permits(record, peer.selected, record.data);
  };
  if (operation === 'read') return read;
  const write = async (record) => {
    if (!writable(record.scope) || peer) return false;
    const canRead = await read(record);
    if (!canRead) return false;
    const principal = await hosting.principal(client);
    if (!principal?.perms.includes('send-message')) return false;
    return (
      record.data.author === principal.userId &&
      hosting.writable(principal, record.scope)
    );
  };
  write.parent = read;
  return write;
};

({
  async storageGrants(client, scopes, writable) {
    const profiles = await profilesOf(scopes);
    const write = (scope) =>
      writable === true || Boolean(writable?.includes?.(scope));
    const rules = Array.from(profiles, ([namespace, profile]) => ({
      namespace,
      read: true,
      write: write(profile.scope),
      sync: true,
    }));
    const resource = async (operation, ref) => {
      const profile = profiles.get(ref.namespace);
      const allows = permits(client, operation, write);
      const record = await attachmentOf(profile, ref, allows);
      if (!record) return false;
      const peers = domain['node-peer'];
      if (operation !== 'read' || !peers.mirrors(record.scope)) return true;
      const present = await db.globalstorage.storage.binary.has(ref);
      if (!present) {
        await peers.connector?.download(record.scope, ref);
      }
      return Boolean(await attachmentOf(profile, ref, allows));
    };
    return { rules, resource };
  },

  async mirrorGrants(scopes) {
    const profiles = await profilesOf(scopes);
    const rules = Array.from(profiles.keys(), (namespace) => ({
      namespace,
      write: true,
      sync: true,
    }));
    const resource = async (operation, ref) => {
      if (operation !== 'write') return false;
      const allows = (record) => domain['node-peer'].mirrors(record.scope);
      return Boolean(
        await attachmentOf(profiles.get(ref.namespace), ref, allows),
      );
    };
    return { rules, resource };
  },

  async publishBinary(ref, context, read) {
    const client = context.client ?? context.peer;
    const principal = await domain.hosting.principal(client);
    if (!principal) return false;
    const selected = domain.hosting.connection(client, principal).selected;
    const profile = (await profilesOf(selected)).get(ref.namespace);
    const allows = permits(client, 'write', () => true);
    const record = await attachmentOf(profile, ref, allows);
    if (!record) return false;
    const { chat } = db.globalstorage;
    if (record.entity !== chat.PROFILE_PHOTO) return true;
    if (ref.size > MAX_PHOTO_SIZE) return false;
    const bytes = await read(0, ref.size);
    return (
      chat.isProfileJpeg(bytes) &&
      Boolean(await attachmentOf(profile, ref, allows))
    );
  },
});
