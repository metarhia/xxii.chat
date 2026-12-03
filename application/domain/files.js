const LIMIT = 256;
const BLOCK = 4 * 1024 * 1024;
const CHECKSUM = /^[0-9a-f]{64}$/;
const HOSTED = /^hosted:(chat|feed):([a-z0-9-]{1,64})$/;
const BYTE_ENTITY = 'attachment-bytes';
const BYTE_SCOPE = 'local:attachments';
const MISSING_BINARY = 'Sealed binary file is missing';
const PARENT_DOWNLOADS = 4;
const PEER_STREAMS = 4;
const unavailable = () => new DomainError('nodepeer/unavailable');

const hasChecksum = (value) =>
  typeof value === 'string' && CHECKSUM.test(value);
const isId = (value) =>
  typeof value === 'string' && value.length > 0 && value.length <= 128;
const isSize = (size) =>
  Number.isSafeInteger(size) &&
  size > 0 &&
  size <= db.globalstorage.chat.MAX_FILE_SIZE;

const isPhoto = (record) =>
  record?.entity === db.globalstorage.chat.PROFILE_PHOTO;

const namespaceOf = (file) =>
  isPhoto(file) ? `profile-photo:${file.scope}` : file.scope;

const byteId = (namespace, checksum) => {
  const input = JSON.stringify([namespace, checksum]);
  const digest = node.crypto.createHash('sha256').update(input).digest('hex');
  return `bytes-${digest}`;
};

const validAttachment = (record, checksum) => {
  if (isPhoto(record)) {
    return (
      !record.deleted &&
      record.data?.active === true &&
      record.data.checksum === checksum
    );
  }
  if (record?.entity !== 'file' || record.deleted) return false;
  const { data, scope } = record;
  const target = HOSTED.exec(scope);
  return (
    target !== null &&
    data?.chat === target[2] &&
    data.checksum === checksum &&
    data.fileId === undefined &&
    isId(data.message) &&
    isSize(data.size)
  );
};

const boundAttachment = async (record, checksum, canRead) => {
  if (!validAttachment(record, checksum)) return false;
  const allowed = await canRead(record);
  if (!allowed) return false;
  const { replica, chat } = db.globalstorage;
  const current = await replica.read(record.id);
  if (current?.revision !== record.revision) return false;
  if (isPhoto(record)) return true;
  const parent = await replica.read(record.data.message);
  const feed = record.scope.startsWith('hosted:feed:');
  const linked =
    chat.isAttachmentParent(parent, record.data.chat, feed) &&
    parent.scope === record.scope &&
    !parent.deleted &&
    !parent.data.deleted &&
    parent.data.author === record.data.author;
  return linked && canRead(parent);
};

const permitted = (client, record, checksum) =>
  boundAttachment(record, checksum, (row) =>
    domain.hosting.canRead(client, row.id),
  );

const matching = (storage, file) => {
  const { scope, data } = file;
  return (
    storage?.entity === BYTE_ENTITY &&
    storage.scope === BYTE_SCOPE &&
    !storage.deleted &&
    storage.data?.checksum === data.checksum &&
    storage.data.hosted === scope &&
    storage.data.binary?.namespace === namespaceOf(file) &&
    storage.data.binary.size === data.size
  );
};

const stored = async (attachment) => {
  const id = byteId(namespaceOf(attachment), attachment.data.checksum);
  const record = await db.globalstorage.replica.read(id);
  return matching(record, attachment) ? record : null;
};

const hasBytes = async (file) => {
  const previous = await stored(file);
  if (!previous) return false;
  const { replica } = db.globalstorage;
  try {
    await replica.binaryManifest(previous.id, (row) => matching(row, file));
    return true;
  } catch (error) {
    if (error.message !== MISSING_BINARY) throw error;
    return false;
  }
};

const attachmentOf = async (client, checksum, id, accept = () => true) => {
  if (!hasChecksum(checksum) || !isId(id)) return null;
  const { replica } = db.globalstorage;
  const record = await replica.read(id);
  const allowed = await permitted(client, record, checksum);
  if (!allowed) return null;
  const accepted = await accept(record);
  return accepted ? record : null;
};

const writeUpload = async (replica, id, stream, file, options) => {
  const { permit, signal, progress } = options;
  const hash = node.crypto.createHash('sha256');
  const { checksum, size } = file.data;
  const photo = isPhoto(file) ? new Uint8Array(size) : null;
  let written = 0;
  for await (const chunk of stream) {
    signal.throwIfAborted();
    if (written + chunk.byteLength > size) {
      throw new Error('Unexpected file length');
    }
    const allowed = await permit();
    if (!allowed) throw new Error('Attachment is unavailable');
    hash.update(chunk);
    photo?.set(chunk, written);
    if (progress && !progress.sealed) {
      let index = 0;
      while (index < chunk.byteLength) {
        const offset = written + index;
        const previous = progress.size - offset;
        const limit = previous > 0 ? Math.min(BLOCK, previous) : BLOCK;
        const next = Math.min(chunk.byteLength, index + limit);
        await replica.appendBinary(id, chunk.subarray(index, next), { offset });
        index = next;
      }
    }
    written += chunk.byteLength;
  }
  signal.throwIfAborted();
  if (written !== size || hash.digest('hex') !== checksum) {
    throw new Error('File does not match its checksum');
  }
  if (photo && !db.globalstorage.chat.isProfileJpeg(photo)) {
    throw new Error('Invalid profile photo');
  }
};

const sendBinary = (client, id, file, byteRange, lease) => {
  const { permit, prepare, release, signal: life } = lease;
  const { offset, length } = byteRange;
  const { checksum } = file.data;
  life.throwIfAborted();
  const stream = client.createStream(checksum, length, id);
  const abort = new AbortController();
  const signal = AbortSignal.any([abort.signal, life]);
  const stop = () => abort.abort();
  const cancel = () =>
    Promise.resolve()
      .then(() => stream.terminate())
      .catch(() => {});
  stream.on('close', stop);
  signal.addEventListener('abort', cancel, { once: true });
  const source = db.globalstorage.replica.readBinary(
    byteId(namespaceOf(file), checksum),
    { offset, length, signal },
    (record) => matching(record, file) && permit(),
  );
  const write = async () => {
    await prepare?.(signal);
    for await (const chunk of source) {
      const allowed = await permit();
      if (!allowed) throw unavailable();
      signal.throwIfAborted();
      if (!stream.write(chunk)) await stream.toPromise('drain');
    }
    stream.end();
  };
  write()
    .catch(cancel)
    .finally(() => {
      stream.off('close', stop);
      signal.removeEventListener('abort', cancel);
      release?.();
    })
    .catch(() => {});
  return { id: stream.id, size: length };
};

const peerAttachment = async (client, args) => {
  const peers = domain['node-peer'];
  const session = peers.current(client);
  const { scope, attachment, checksum, revision } = args ?? {};
  if (
    !session?.selected.has(scope) ||
    !isId(attachment) ||
    !hasChecksum(checksum) ||
    !hasChecksum(revision)
  ) {
    throw unavailable();
  }
  const { replica } = db.globalstorage;
  const version = domain.hosting.version;
  const current = () =>
    peers.current(client) === session && domain.hosting.version === version;
  const file = await replica.read(attachment);
  if (file?.scope !== scope || file.revision !== revision) throw unavailable();
  const permit = async () => {
    if (!current()) return false;
    const position = replica.position;
    const allowed = await boundAttachment(file, checksum, (row) =>
      domain.hosting.permits(row, session.selected, row.data),
    );
    return allowed && current() && replica.position === position;
  };
  const manifest = await replica.binaryManifest(
    byteId(namespaceOf(file), checksum),
    (record) => matching(record, file) && permit(),
  );
  const allowed = await permit();
  if (!allowed) throw unavailable();
  return { file, manifest, permit, session, signal: session.controller.signal };
};

const fetchParent = async (file, lease, previous) => {
  const { replica } = db.globalstorage;
  const { id: attachment, revision, scope } = file;
  const { checksum, size } = file.data;
  const parent = domain['node-peer'].connector?.files(scope);
  if (!parent) throw unavailable();
  const { permit, confirm, signal: owner } = lease;
  const signal = AbortSignal.any([parent.signal, owner]);
  const recheck = async () => {
    signal.throwIfAborted();
    const allowed = await permit();
    if (!allowed || !parent.check()) throw unavailable();
  };
  await recheck();
  const request = { scope, attachment, checksum, revision };
  const source = await parent.manifest(request);
  if (
    source?.size !== size ||
    (previous && source.digest !== previous.data.binary.digest)
  ) {
    throw unavailable();
  }
  await recheck();
  const namespace = namespaceOf(file);
  const id = byteId(namespace, checksum);
  const transfer = `parent-${id}`;
  await replica.beginBinary({
    id: transfer,
    namespace,
    manifest: source,
  });
  const progress = await replica.resumeBinary(transfer, { signal });
  if (!progress.sealed) {
    const { manifest } = progress;
    const received = new Set(progress.received);
    for (const [index] of manifest.chunks.entries()) {
      if (received.has(index)) continue;
      await recheck();
      const length = Math.min(
        manifest.chunkSize,
        size - index * manifest.chunkSize,
      );
      const bytes = await parent.chunk(
        { ...request, index, digest: manifest.digest },
        length,
        signal,
      );
      await recheck();
      await replica.writeBinaryChunk(transfer, index, bytes);
    }
    const hash = node.crypto.createHash('sha256');
    const photo = isPhoto(file) ? new Uint8Array(size) : null;
    let offset = 0;
    for await (const bytes of replica.readPendingBinary(transfer, { signal })) {
      hash.update(bytes);
      photo?.set(bytes, offset);
      offset += bytes.length;
    }
    const valid = !photo || db.globalstorage.chat.isProfileJpeg(photo);
    if (hash.digest('hex') !== checksum || !valid) {
      await replica.abortBinary(transfer);
      throw unavailable();
    }
  }
  if (previous) {
    await recheck();
    await replica.sealBinary(transfer, { signal });
  }
  const position = replica.position;
  await recheck();
  await replica.publishBinary(
    transfer,
    {
      id,
      entity: BYTE_ENTITY,
      scope: BYTE_SCOPE,
      fields: { checksum, hosted: scope },
      sync: false,
    },
    {
      signal,
      async confirm() {
        await confirm();
        if (!parent.check() || replica.position !== position) {
          throw unavailable();
        }
      },
    },
  );
};

({
  uploads: new Set(),
  downloads: new Map(),

  validBytes(record, data) {
    const { id, scope, deleted } = record;
    const { checksum, hosted, binary } = data;
    const namespace = binary?.namespace;
    return (
      !deleted &&
      scope === BYTE_SCOPE &&
      hasChecksum(checksum) &&
      typeof hosted === 'string' &&
      HOSTED.test(hosted) &&
      (namespace === hosted || namespace === `profile-photo:${hosted}`) &&
      id === byteId(namespace, checksum) &&
      hasChecksum(binary.digest) &&
      isSize(binary.size) &&
      Object.keys(data).length === 3 &&
      Object.keys(binary).length === 3
    );
  },

  async missing(client, args) {
    const { attachments } = args ?? {};
    const empty = { missing: [], present: [] };
    if (!Array.isArray(attachments)) return empty;
    const principal = await domain.hosting.principal(client);
    if (!principal?.perms.includes('send-message')) return empty;
    const access = await domain.hosting.access({ client });
    if (!access) return empty;
    const own = (record) =>
      record.data.author === principal.userId &&
      domain.hosting.writable(principal, record.scope);
    const missing = [];
    const present = [];
    for (const item of attachments.slice(0, LIMIT)) {
      if (!isId(item?.id)) continue;
      const file = await attachmentOf(client, item.checksum, item.id, own);
      if (!file) continue;
      const exists = await hasBytes(file);
      const result = exists ? present : missing;
      result.push(file.id);
    }
    const current = await domain.hosting.access({ client });
    return current?.version === access.version ? { missing, present } : empty;
  },

  async save(client, stream, { checksum, attachment }) {
    const { replica } = db.globalstorage;
    let transfer = null;
    let publishing = false;
    let claimed = false;
    let staging = false;
    let signal = null;
    let cancel = null;
    try {
      const principal = await domain.hosting.principal(client);
      if (!principal?.perms.includes('send-message')) {
        throw new DomainError('auth/denied');
      }
      const own = (record) =>
        record.data.author === principal.userId &&
        domain.hosting.writable(principal, record.scope);
      const file = await attachmentOf(client, checksum, attachment, own);
      if (!file || file.data.size !== stream?.size) {
        throw new Error('Attachment is unavailable');
      }
      const access = await domain.hosting.access({ client });
      if (!access) throw new Error('Attachment is unavailable');
      ({ signal } = access.outbound);
      cancel = () => stream.terminate().catch(() => {});
      signal.addEventListener('abort', cancel, { once: true });
      signal.throwIfAborted();
      const permit = async () => {
        const current = await domain.hosting.principal(client);
        const writable =
          current?.sessionId === principal.sessionId &&
          domain.hosting.writable(current, file.scope);
        return writable && permitted(client, file, checksum);
      };
      const confirm = async () => {
        const current = await domain.hosting.access({ client });
        if (current?.version !== access.version) {
          throw new Error('Attachment is unavailable');
        }
      };
      const namespace = namespaceOf(file);
      const id = byteId(namespace, checksum);
      transfer = `upload-${id}`;
      const { uploads } = domain.files;
      if (uploads.has(transfer)) {
        throw new Error('Attachment upload is in progress');
      }
      uploads.add(transfer);
      claimed = true;
      const previous = await hasBytes(file);
      let progress = null;
      if (!previous) {
        const opened = await replica.beginBinary({
          id: transfer,
          namespace,
        });
        staging = !opened.sealed;
        progress = await replica.resumeBinary(transfer, { signal });
      }
      await writeUpload(replica, transfer, stream, file, {
        permit,
        signal,
        progress,
      });
      const allowed = await permit();
      if (!allowed) throw new Error('Attachment is unavailable');
      if (previous) {
        await confirm();
        return true;
      }
      publishing = true;
      await replica.publishBinary(
        transfer,
        {
          id,
          entity: BYTE_ENTITY,
          scope: BYTE_SCOPE,
          fields: { checksum, hosted: file.scope },
          sync: false,
        },
        { signal, confirm },
      );
      return true;
    } catch (error) {
      await stream?.terminate().catch(() => {});
      if (staging && !publishing) {
        await replica.abortBinary(transfer).catch(() => {});
      }
      throw error;
    } finally {
      if (cancel) signal.removeEventListener('abort', cancel);
      if (claimed) domain.files.uploads.delete(transfer);
    }
  },

  async send(client, checksum, id, attachment) {
    const principal = await domain.hosting.principal(client);
    if (!principal || !isId(id)) {
      throw new Error('Attachment is unavailable');
    }
    const accept = (record) =>
      domain['node-peer'].mirrors(record.scope) || stored(record);
    const file = await attachmentOf(client, checksum, attachment, accept);
    if (!file) throw new Error('Attachment is unavailable');
    const { replica } = db.globalstorage;
    const access = await domain.hosting.access({ client });
    if (!access) throw new Error('Attachment is unavailable');
    const bytes = byteId(namespaceOf(file), checksum);
    const permit = async () => {
      const allowed = await permitted(client, file, checksum);
      if (!allowed) return false;
      return domain.auth.principal(client)?.sessionId === principal.sessionId;
    };
    const confirm = async () => {
      const current = await domain.hosting.access({ client });
      if (current?.version !== access.version) throw unavailable();
    };
    const signal = access.outbound.signal;
    const authorize = async (record) => matching(record, file) && permit();
    const fromParent = domain['node-peer'].mirrors(file.scope);
    const manifestOf = async (local) => {
      if (!local) return null;
      try {
        return await replica.binaryManifest(bytes, authorize);
      } catch (error) {
        if (!fromParent || error.message !== MISSING_BINARY) throw error;
        return null;
      }
    };
    const local = await stored(file);
    const manifest = await manifestOf(local);
    const range = { offset: 0, length: file.data.size };
    if (manifest) {
      return sendBinary(client, id, file, range, { permit, signal });
    }
    if (!fromParent) throw new Error('Attachment is unavailable');
    const prepare = async (signal) => {
      const previous = await stored(file);
      const manifest = await manifestOf(previous);
      if (manifest) return;
      const { downloads } = domain.files;
      let pending = downloads.get(bytes);
      if (!pending) {
        if (downloads.size >= PARENT_DOWNLOADS) throw unavailable();
        const lease = { permit, confirm, signal };
        pending = fetchParent(file, lease, previous).finally(() =>
          downloads.delete(bytes),
        );
        downloads.set(bytes, pending);
      }
      await pending;
    };
    return sendBinary(client, id, file, range, { permit, prepare, signal });
  },

  async peerManifest(client, args) {
    try {
      const { manifest } = await peerAttachment(client, args);
      return { manifest };
    } catch {
      return unavailable();
    }
  },

  async peerChunk(client, args) {
    const { stream, index, digest } = args ?? {};
    if (!isId(stream) || !Number.isSafeInteger(index) || index < 0) {
      return unavailable();
    }
    try {
      const lease = await peerAttachment(client, args);
      const { manifest, file, session } = lease;
      if (
        digest !== manifest.digest ||
        index >= manifest.chunks.length ||
        session.fileStreams >= PEER_STREAMS
      ) {
        return unavailable();
      }
      const offset = index * manifest.chunkSize;
      const length = Math.min(manifest.chunkSize, manifest.size - offset);
      const release = () => session.fileStreams--;
      session.fileStreams++;
      try {
        const range = { offset, length };
        return sendBinary(client, stream, file, range, { ...lease, release });
      } catch (error) {
        release();
        throw error;
      }
    } catch {
      return unavailable();
    }
  },
});
