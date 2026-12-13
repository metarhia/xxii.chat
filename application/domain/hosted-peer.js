const MAX_SCOPES = 256;
const MAX_SYNC_PEERS = 64;
const LEASE_MS = 60_000;
const DEVICE = /^[a-f0-9]{64}$/;
const RESOURCE = /^hosted:(chat|feed):([a-z0-9-]{1,64})$/;

const targetOf = (scope) => {
  const match = typeof scope === 'string' ? RESOURCE.exec(scope) : null;
  return match ? { scope, entity: match[1], id: match[2] } : null;
};

const currentSelection = (client, principal) => {
  const state = domain.hosting.connections.get(client);
  return state?.sessionId === principal.sessionId ? state : null;
};

const currentAuth = (before, after) =>
  after?.userId === before.userId &&
  after.deviceId === before.deviceId &&
  after.sessionId === before.sessionId &&
  after.head === before.head;

const validReference = (value) =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= 128 &&
  value.isWellFormed();

const attachmentOf = async (item, scope, clients) => {
  const { id, revision, checksum, size, parent, parentRevision } = item ?? {};
  const { products, chat } = db.globalstorage;
  if (
    !validReference(id) ||
    !validReference(parent) ||
    typeof revision !== 'string' ||
    !DEVICE.test(revision) ||
    typeof parentRevision !== 'string' ||
    !DEVICE.test(parentRevision) ||
    typeof checksum !== 'string' ||
    !DEVICE.test(checksum) ||
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > chat.MAX_FILE_SIZE
  ) {
    return null;
  }
  const file = await products.read(id, { scope });
  const container = targetOf(scope);
  const photo = file?.entity === chat.PROFILE_PHOTO;
  if (
    (!photo && file?.entity !== 'file') ||
    file.deleted ||
    file.revision !== revision ||
    file.scope !== scope ||
    file.data?.chat !== container.id ||
    file.data.checksum !== checksum ||
    file.data.size !== size ||
    (!photo && file.data.message !== parent) ||
    file.data.fileId !== undefined ||
    file.data.length !== undefined ||
    typeof file.data.author !== 'string' ||
    !DEVICE.test(file.data.author)
  ) {
    return null;
  }
  if (photo) {
    const bound = await chat.isProfilePhotoReference(file);
    if (
      parent !== id ||
      parentRevision !== revision ||
      !file.data.active ||
      !bound
    ) {
      return null;
    }
  } else {
    const holder = await products.read(parent, { scope });
    const feed = container.entity === 'feed';
    if (
      !chat.isAttachmentParent(holder, container.id, feed) ||
      holder.scope !== scope ||
      holder.revision !== parentRevision ||
      holder.deleted ||
      holder.data?.deleted ||
      holder.data?.author !== file.data.author
    ) {
      return null;
    }
  }
  const hosting = domain.hosting;
  for (const client of clients) {
    const fileAllowed = await hosting.canRead(client, id);
    if (!fileAllowed) return null;
    if (!photo) {
      const holderAllowed = await hosting.canRead(client, parent);
      if (!holderAllowed) return null;
    }
  }
  const current = await products.read(id, { scope });
  const currentHolder = await products.read(parent, { scope });
  if (
    current?.revision !== revision ||
    currentHolder?.revision !== parentRevision
  ) {
    return null;
  }
  return [id, revision, parent, parentRevision, checksum, size];
};

({
  subscriptions: new WeakMap(),

  watchSync(client, device, version, signal) {
    if (signal.aborted) return false;
    const service = domain['hosted-peer'];
    let watched = service.subscriptions.get(client);
    if (!watched) {
      watched = new Map();
      service.subscriptions.set(client, watched);
    }
    const prior = watched.get(device);
    if (prior?.version === version) {
      prior.timer.refresh();
      return true;
    }
    prior?.revoke();
    if (watched.size >= MAX_SYNC_PEERS) {
      watched.values().next().value.revoke();
    }
    const revoke = () => {
      const entry = watched.get(device);
      if (entry?.revoke !== revoke) return;
      signal.removeEventListener('abort', revoke);
      clearTimeout(entry.timer);
      watched.delete(device);
      try {
        client.emit('hosting/peerRevoked', { device });
      } catch {
        return undefined;
      }
    };
    const timer = setTimeout(revoke, LEASE_MS);
    timer.unref?.();
    watched.set(device, { version, revoke, timer });
    signal.addEventListener('abort', revoke, { once: true });
    return true;
  },

  async approve(client, input) {
    const { device, scopes, attachment } = input ?? {};
    if (
      typeof device !== 'string' ||
      !DEVICE.test(device) ||
      !Array.isArray(scopes) ||
      scopes.length === 0 ||
      scopes.length > MAX_SCOPES ||
      new Set(scopes).size !== scopes.length
    ) {
      return null;
    }
    const targets = scopes.map(targetOf);
    if (targets.includes(null)) return null;
    const presence = domain.presence.clients;
    const remote = presence.get(device);
    if (!remote || remote === client) return null;
    const hosting = domain.hosting;
    const own = await hosting.principal(client);
    const other = await hosting.principal(remote);
    if (
      !own ||
      !other ||
      other.deviceId !== device ||
      own.deviceId === device ||
      presence.get(own.deviceId) !== client
    ) {
      return null;
    }
    const left = currentSelection(client, own);
    const right = currentSelection(remote, other);
    if (!left || !right) return null;
    const hostVersion = hosting.version;
    const leftVersion = left.version;
    const rightVersion = right.version;
    const approved = [];
    for (const target of targets) {
      const { scope } = target;
      if (!left.selected.has(scope) || !right.selected.has(scope)) continue;
      const allowed = await hosting.approved(scope);
      if (!allowed) continue;
      if (await hosting.resource(target)) approved.push(scope);
    }
    if (approved.length === 0) return null;
    let binding = null;
    if (attachment !== undefined) {
      if (approved.length !== 1 || scopes.length !== 1) return null;
      binding = await attachmentOf(attachment, approved[0], [client, remote]);
      if (!binding) return null;
    }
    const nextOwn = await hosting.principal(client);
    const nextOther = await hosting.principal(remote);
    if (
      !currentAuth(own, nextOwn) ||
      !currentAuth(other, nextOther) ||
      presence.get(own.deviceId) !== client ||
      presence.get(device) !== remote ||
      currentSelection(client, own) !== left ||
      currentSelection(remote, other) !== right ||
      left.version !== leftVersion ||
      right.version !== rightVersion ||
      hosting.version !== hostVersion
    ) {
      return null;
    }
    approved.sort();
    const send = approved.filter((scope) => hosting.writable(nextOwn, scope));
    const receive = approved.filter((scope) =>
      hosting.writable(nextOther, scope),
    );
    const version = node.crypto.hash(
      'sha256',
      JSON.stringify([
        own.sessionId,
        own.head,
        other.sessionId,
        other.head,
        leftVersion,
        rightVersion,
        hostVersion,
        approved,
        send,
        receive,
        binding,
      ]),
    );
    if (!binding) {
      const signal = AbortSignal.any([
        domain.auth.permissionSignal(client, nextOwn.sessionId, nextOwn.head),
        domain.auth.permissionSignal(
          remote,
          nextOther.sessionId,
          nextOther.head,
        ),
        left.control.signal,
        right.control.signal,
        hosting.control.signal,
      ]);
      if (!domain['hosted-peer'].watchSync(client, device, version, signal)) {
        return null;
      }
    }
    return {
      version,
      device,
      userId: other.userId,
      send,
      receive,
      scopes: approved,
    };
  },
});
