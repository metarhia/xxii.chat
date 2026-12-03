import { sendBlob, writeBlob } from './files.js';

const PENDING = 8;
const TRANSFER_MS = 20_000;
const MAX_BYTES = 17 * 1024 * 1024;

const readBlob = async (stream, expected) => {
  if (
    expected !== undefined &&
    (!Number.isSafeInteger(expected) || expected < 1 || expected > MAX_BYTES)
  ) {
    throw new Error('Invalid protected file stream size');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.byteLength;
    if (size > (expected ?? MAX_BYTES)) {
      throw new Error('Invalid protected file stream size');
    }
    chunks.push(chunk);
  }
  if (!size || (expected !== undefined && size !== expected)) {
    throw new Error('Invalid protected file stream size');
  }
  return new Blob(chunks);
};

const receiveBlob = async (client, call) => {
  const readable = client.createReadable();
  const timer = setTimeout(
    () => readable.terminate().catch(() => {}),
    TRANSFER_MS,
  );
  const payload = readBlob(readable);
  payload.catch(() => {});
  try {
    const answer = await call(readable.id);
    if (answer === null) {
      await readable.terminate().catch(() => {});
      return null;
    }
    const blob = await payload;
    if (blob.size !== answer.size) {
      throw new Error('Invalid protected file stream size');
    }
    return blob;
  } catch (error) {
    await readable.terminate().catch(() => {});
    throw error;
  } finally {
    clearTimeout(timer);
  }
};

const createPeerFileLink = (options) => {
  const { principal, browser, report } = options;
  const pending = new Map();
  let host = null;
  let client = null;

  const device = () => principal()?.deviceId ?? null;
  const local = () => browser()?.api?.peerfiles;

  const approved = () => {
    const target = device();
    if (!target || !local()) throw new Error('Peer file link is unavailable');
    return target;
  };

  const authorizedHave = (scope, ids) =>
    local().serveHave({ device: approved(), scope, ids });

  const authorizedRead = (scope, id) => {
    const target = approved();
    const worker = browser();
    return receiveBlob(worker, (stream) =>
      local().serveGet({ device: target, scope, id, stream }),
    );
  };

  const complete = (request, args) => {
    const frame = pending.get(request);
    if (
      !frame ||
      frame.device !== device() ||
      frame.scope !== args.scope ||
      frame.id !== args.id
    ) {
      return null;
    }
    pending.delete(request);
    clearTimeout(frame.timer);
    return frame;
  };

  const reply = async (frame) => {
    const { request, scope, ids, id } = frame;
    const target = approved();
    const peer = client.api.peerfiles;
    if (ids) {
      const result = await authorizedHave(scope, ids);
      if (device() === target) {
        await peer.replyHave({ request, scope, ids: result.ids });
      }
      return;
    }
    const blob = await authorizedRead(scope, id);
    if (device() !== target) return;
    const body = { request, scope, id };
    if (blob) {
      await sendBlob(client, blob, (stream) =>
        peer.replyGet({ ...body, stream }),
      );
    } else {
      await peer.replyGet(body);
    }
  };

  const onRequest = (frame) => reply(frame).catch(report);

  const serve = (server) => {
    host = server;
    server.register('peerfiles', {
      have: ({ scope, ids }) => authorizedHave(scope, ids),
      get: async ({ scope, id, stream }, context) => {
        const target = approved();
        const blob = await authorizedRead(scope, id);
        if (!blob || target !== device()) return null;
        const output = context.client.createStream(id, blob.size, stream);
        writeBlob(output, blob).catch(() => output.terminate());
        return { size: blob.size };
      },
      replyHave: async (args) => {
        const frame = complete(args.request, args);
        if (!frame || !frame.ids) return false;
        return local().replyHave({
          request: args.request,
          device: frame.device,
          scope: frame.scope,
          ids: args.ids,
        });
      },
      replyGet: async (args, context) => {
        const incoming = args.stream
          ? context.client.getStream(args.stream)
          : null;
        const frame = complete(args.request, args);
        if (!frame || frame.ids) {
          await incoming?.terminate();
          return false;
        }
        const body = {
          request: args.request,
          device: frame.device,
          scope: frame.scope,
          id: frame.id,
        };
        if (!incoming) return local().replyGet(body);
        try {
          const timer = setTimeout(
            () => incoming.terminate().catch(() => {}),
            TRANSFER_MS,
          );
          let blob;
          try {
            blob = await readBlob(incoming, incoming.size);
          } finally {
            clearTimeout(timer);
          }
          if (device() !== frame.device) return false;
          return await sendBlob(browser(), blob, (stream) =>
            local().replyGet({ ...body, stream }),
          );
        } finally {
          await incoming.terminate().catch(() => {});
        }
      },
    });
  };

  const join = (connection) => {
    client?.api.peerfiles?.off('request', onRequest);
    client = connection;
    client.api.peerfiles.on('request', onRequest);
  };

  const request = async (frame) => {
    if (frame.device !== approved()) return false;
    if (host) {
      if (pending.size >= PENDING || pending.has(frame.request)) return false;
      const timer = setTimeout(
        () => pending.delete(frame.request),
        TRANSFER_MS,
      );
      pending.set(frame.request, { ...frame, timer });
      const { device: target, ...wire } = frame;
      if (target !== device()) return false;
      host.broadcast('peerfiles/request', wire);
      return true;
    }
    const remote = client?.api.peerfiles;
    if (!remote) return false;
    const { request: key, device: target, scope, ids, id } = frame;
    if (ids) {
      const result = await remote.have({ scope, ids });
      return local().replyHave({
        request: key,
        device: target,
        scope,
        ids: result.ids,
      });
    }
    const blob = await receiveBlob(client, (stream) =>
      remote.get({ scope, id, stream }),
    );
    const body = { request: key, device: target, scope, id };
    if (!blob) return local().replyGet(body);
    return sendBlob(browser(), blob, (stream) =>
      local().replyGet({ ...body, stream }),
    );
  };

  const close = () => {
    client?.api.peerfiles?.off('request', onRequest);
    for (const { timer } of pending.values()) clearTimeout(timer);
    pending.clear();
  };

  return { serve, join, request, close };
};

export { createPeerFileLink };
