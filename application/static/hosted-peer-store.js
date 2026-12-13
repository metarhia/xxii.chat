import { isAttachmentParent } from './chat.js';
import { Permissions } from './globalstorage.js';
import { isDeviceId, isHex64, isUserId } from './ids.js';
import { validateHostedSyncRecord } from './hosted-records.js';
import { hostedRules } from './hosted-sync.js';
import { findProductRecord } from './storage-schema.js';
import {
  PROFILE_PHOTO,
  isProfilePhotoReference,
  isProfileJpeg,
} from './hosted-profile-photo.js';
import {
  MAX_TRANSFERS,
  TRANSFER_MS,
  fileOf,
  validToken,
} from './hosted-peer-files.js';
import { readBytes, waitForBinary } from './binary-io.js';

const MAX_REACHABLE = 64;
const MAX_PENDING = 16;
const MAX_RECORDS = 32;
const SCOPE = /^hosted:(chat|feed):([a-z0-9-]{1,64})$/;

const sameConnection = (left, right) =>
  left?.client === right.client &&
  left.sessionId === right.sessionId &&
  left.node === right.node &&
  left.userId === right.userId &&
  left.deviceId === right.deviceId;

const readScopes = (scopes, known) =>
  Array.isArray(scopes) &&
  scopes.length <= known.size &&
  new Set(scopes).size === scopes.length &&
  scopes.every((scope) => known.has(scope));

const createHostedPeerStore = ({
  storage,
  proxy,
  connection,
  access,
  lease,
  attachments,
  transfer,
}) => {
  const devices = new Map();
  const fetching = new Map();
  const watching = new WeakSet();
  const watchedUnits = new WeakSet();
  let leader = null;
  let pending = 0;
  let transfers = 0;

  const retire = (link) => {
    link.controller.abort();
    devices.delete(link.device);
  };

  const setReachable = (list, client) => {
    if (!Array.isArray(list) || typeof client?.on !== 'function') return;
    if (leader !== client) {
      for (const link of devices.values()) retire(link);
      leader = client;
    }
    const current = new Set(list.slice(0, MAX_REACHABLE).filter(isDeviceId));
    for (const link of devices.values()) {
      if (!current.has(link.device)) retire(link);
    }
    for (const device of current) {
      if (!devices.has(device)) {
        devices.set(device, {
          device,
          controller: new AbortController(),
          sessionControl: new AbortController(),
          syncControl: new AbortController(),
          session: '',
          busy: false,
          cursor: null,
          token: null,
          version: '',
        });
      }
    }
    if (watching.has(client)) return;
    watching.add(client);
    client.on('close', () => {
      if (leader !== client) return;
      leader = null;
      for (const link of devices.values()) retire(link);
    });
  };

  const locate = (input, client) => {
    const { device, userId, session } = input ?? {};
    if (client !== leader || !isUserId(userId) || !validToken(session)) {
      return null;
    }
    const link = devices.get(device);
    if (!link) return null;
    if (link.session !== session) {
      link.sessionControl.abort();
      link.sessionControl = new AbortController();
      link.session = session;
      link.token = null;
      link.cursor = null;
      link.version = '';
    }
    return link;
  };

  const claim = (input, client) => {
    const link = locate(input, client);
    if (!link || link.busy || pending >= MAX_PENDING) return null;
    link.busy = true;
    pending++;
    return link;
  };

  const release = (link) => {
    link.busy = false;
    pending--;
  };

  const approval = async (input, link, file) => {
    const current = connection();
    if (!current?.client?.active || current.deviceId === link.device) {
      return null;
    }
    const selection = lease();
    if (selection.signal.aborted || selection.scopes.size === 0) return null;
    if (file && !selection.scopes.has(file.scope)) return null;
    const signals = [
      selection.signal,
      link.controller.signal,
      link.sessionControl.signal,
    ];
    if (!file) signals.push(link.syncControl.signal);
    const signal = AbortSignal.any(signals);
    const policy = await access();
    if (
      policy?.signal !== selection.signal ||
      policy.userId !== current.userId
    ) {
      return null;
    }
    const { client } = current;
    if (!client.api.hosting?.peer) await client.load('hosting');
    const unit = client.api.hosting;
    const remote = unit?.peer;
    if (typeof remote !== 'function') return null;
    if (!watchedUnits.has(unit)) {
      watchedUnits.add(unit);
      unit.on('peerRevoked', ({ device }) => {
        if (connection()?.client !== client) return;
        const peer = devices.get(device);
        if (!peer) return;
        peer.sessionControl.abort();
        peer.session = '';
        peer.syncControl.abort();
        peer.syncControl = new AbortController();
        peer.cursor = null;
        peer.token = null;
        peer.version = '';
      });
    }
    const scopes = file ? [file.scope] : [...selection.scopes];
    const requested = new Set(scopes);
    const args = { device: link.device, scopes };
    if (file) args.attachment = file.binding;
    const grant = await remote(args);
    if (
      !grant ||
      grant.device !== link.device ||
      grant.userId !== input.userId ||
      !validToken(grant.version) ||
      !readScopes(grant.send, requested) ||
      !readScopes(grant.receive, requested) ||
      !readScopes(grant.scopes, requested) ||
      (file && !grant.scopes.includes(file.scope)) ||
      signal.aborted ||
      !sameConnection(connection(), current) ||
      lease().version !== selection.version
    ) {
      return null;
    }
    const version = JSON.stringify([
      grant.version,
      selection.version,
      link.session,
    ]);
    return { version, signal, grant, userId: current.userId };
  };

  const boundFile = async (file) => {
    const { attachment: id, checksum, size } = file;
    const record = await findProductRecord(storage, id, {
      entities: ['file', PROFILE_PHOTO],
      permit: ({ scope }) => SCOPE.test(scope),
    });
    const photo = record?.entity === PROFILE_PHOTO;
    if ((!photo && record?.entity !== 'file') || record.deleted) return null;
    const { scope, revision, data } = record;
    const target = SCOPE.exec(scope);
    if (
      !target ||
      !isHex64(revision) ||
      data?.chat !== target[2] ||
      data.checksum !== checksum ||
      data.size !== size ||
      data.fileId !== undefined ||
      data.length !== undefined ||
      (!photo && !validToken(data.message)) ||
      !isUserId(data.author)
    ) {
      return null;
    }
    let parent = record;
    if (photo) {
      const bound = await isProfilePhotoReference(record);
      if (!data.active || !bound) return null;
    } else {
      parent = await findProductRecord(storage, data.message, {
        entities: ['message', 'post'],
        scope,
      });
      const feed = target[1] === 'feed';
      if (
        !isAttachmentParent(parent, target[2], feed) ||
        parent.deleted ||
        parent.data?.deleted ||
        parent.scope !== scope ||
        !isHex64(parent.revision) ||
        parent.data.author !== data.author
      ) {
        return null;
      }
    }
    return {
      scope,
      data,
      photo,
      binding: {
        id,
        revision,
        checksum,
        size,
        parent: parent.id,
        parentRevision: parent.revision,
      },
    };
  };

  const fileAccess = async (input, context) => {
    const file = fileOf(input);
    const link = file && locate(input, context?.client);
    if (!link) return null;
    const session = link.sessionControl;
    const reference = await boundFile(file);
    if (!reference || session.signal.aborted) return null;
    const policy = await approval(input, link, reference);
    if (!policy || session.signal.aborted) return null;
    const current = await boundFile(file);
    if (
      current?.binding.revision !== reference.binding.revision ||
      current.binding.parentRevision !== reference.binding.parentRevision ||
      policy.signal.aborted
    ) {
      return null;
    }
    return { policy, reference };
  };

  const transferOf = async (input, context) => {
    const timeout = AbortSignal.timeout(TRANSFER_MS);
    const allowed = await waitForBinary(timeout, fileAccess(input, context));
    if (!allowed) return null;
    const local = attachments();
    if (!local) return null;
    const { policy, reference } = allowed;
    const signal = AbortSignal.any([policy.signal, timeout]);
    const check = async () => {
      signal.throwIfAborted();
      const latest = await waitForBinary(signal, fileAccess(input, context));
      if (latest?.policy.version !== policy.version) {
        throw new Error('Hosted attachment authorization changed');
      }
    };
    return { local, reference, signal, check };
  };

  const openTransfer = async (input, context) => {
    if (transfers >= MAX_TRANSFERS) return null;
    transfers++;
    try {
      const allowed = await transferOf(input, context);
      if (!allowed) return null;
      const { local, reference, signal, check } = allowed;
      const ref = await local.reference(reference.data);
      if (!ref) return null;
      if (reference.photo) {
        const bytes = await local.stream(reference.data, { signal }, (source) =>
          readBytes(source, ref.size),
        );
        if (!isProfileJpeg(bytes)) return null;
      }
      await check();
      return transfer.offer(context.client, ref, {
        signal,
        authorize: async (right, candidate) => {
          if (right !== 'read' || candidate.size !== ref.size) return false;
          await check();
          return true;
        },
      });
    } finally {
      transfers--;
    }
  };

  const receiveTransfer = async (input, context, requested) => {
    const allowed = await waitForBinary(requested, transferOf(input, context));
    if (!allowed) return false;
    const { local, reference, signal, check } = allowed;
    const lifetime = AbortSignal.any([signal, requested]);
    return local.receive(
      { ...reference.data, id: input.attachment },
      { signal: lifetime },
      (file, options) =>
        transfer.download({
          client: context.client,
          device: input.device,
          resource: {
            kind: 'hosted',
            attachment: file.id,
            checksum: file.checksum,
            size: file.size,
          },
          signal: options.signal,
          destination: (remote) => {
            if (
              remote.hash !== 'sha256' ||
              remote.digest !== file.checksum ||
              remote.size !== file.size
            ) {
              throw new Error('Different hosted attachment returned by peer');
            }
            return options.destination;
          },
          authorize: async () => {
            await check();
            return true;
          },
          published: options.published,
        }),
    );
  };

  const fetchTransfer = async (input, context) => {
    const { request } = input ?? {};
    if (
      !validToken(request) ||
      fetching.has(request) ||
      fetching.size >= MAX_TRANSFERS
    ) {
      return false;
    }
    const controller = new AbortController();
    fetching.set(request, { client: context.client, controller });
    try {
      return await receiveTransfer(input, context, controller.signal);
    } finally {
      fetching.delete(request);
    }
  };

  const cancelTransfer = ({ request } = {}, context) => {
    const pending = fetching.get(request);
    if (!pending || pending.client !== context.client) return false;
    pending.controller.abort();
    return true;
  };

  const checkApproval = async (input, link, policy) => {
    policy.signal.throwIfAborted();
    const latest = await approval(input, link);
    if (latest?.version !== policy.version) {
      throw new Error('Hosted peer selection changed');
    }
    policy.signal.throwIfAborted();
  };

  const pull = async (input, context) => {
    const link = claim(input, context?.client);
    if (!link) return null;
    try {
      const policy = await approval(input, link);
      if (!policy) return null;
      const resume =
        input.cursor === link.token && link.version === policy.version;
      const cursor = resume ? link.cursor : null;
      const { signal, grant, userId } = policy;
      const rules = hostedRules(grant.send, ['read'], {
        userId,
        channels: false,
      });
      const access = Permissions.local(rules, { signal });
      const page = await storage.sync.exportPage(cursor, {
        access,
        limit: MAX_RECORDS,
      });
      await checkApproval(input, link, policy);
      signal.throwIfAborted();
      link.cursor = page.cursor;
      link.version = policy.version;
      link.token = crypto.randomUUID();
      return { cursor: link.token, records: page.records, more: page.more };
    } finally {
      release(link);
    }
  };

  const push = async (input, context) => {
    if (!Array.isArray(input?.records) || input.records.length > MAX_RECORDS) {
      return false;
    }
    const link = claim(input, context?.client);
    if (!link) return false;
    try {
      const policy = await approval(input, link);
      if (!policy) return false;
      const { signal, grant } = policy;
      const rules = hostedRules(grant.receive, ['write', 'delete'], {
        userId: grant.userId,
        channels: false,
      });
      const access = Permissions.local(rules, {
        signal,
        validate: validateHostedSyncRecord,
      });
      await storage.sync.importPage(input.records, { access, signal });
      signal.throwIfAborted();
      return true;
    } finally {
      release(link);
    }
  };

  proxy.register('hostedpeerstore', {
    pull,
    push,
    openTransfer,
    fetchTransfer,
    cancelTransfer,
  });
  const close = () => {
    leader = null;
    for (const link of [...devices.values()]) retire(link);
  };

  return { setReachable, close };
};

export { createHostedPeerStore };
