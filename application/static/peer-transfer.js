import { Permissions, registerStorage } from './globalstorage.js';
import { stopStream, waitForBinary } from './binary-io.js';

const UNIT = 'peerbinary';
const CONTROL = 'peertransfer';
const TRANSFER_MS = 20_000;
const MAX_ACTIVE = 8;

const peerError = (message, code) =>
  Object.assign(new Error(message), { code });

const createPeerTransfer = (storage, proxy) => {
  const permissions = new Permissions();
  const pending = new Map();
  let grants = 0;
  let transfers = 0;

  registerStorage(proxy, storage, {
    permissions,
    unit: UNIT,
    binaryOnly: true,
  });

  const offer = (client, reference, { signal, authorize, dispose } = {}) => {
    if (grants >= MAX_ACTIVE) return null;
    const timeout = AbortSignal.timeout(TRANSFER_MS);
    const lifetime = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const { namespace, digest } = reference;
    const rules = [{ namespace, ids: [digest], read: true, sync: true }];
    const options = { client, signal: lifetime, resource: authorize };
    const token = permissions.grant(rules, options);
    const access = permissions.use(token, { client });
    grants++;
    access.signal.addEventListener(
      'abort',
      () => {
        grants--;
        dispose?.();
      },
      { once: true },
    );
    return { token, reference };
  };

  const reply = async ({ request, result, error, stream } = {}, context) => {
    const entry = pending.get(request);
    if (!entry || entry.client !== context.client) {
      try {
        if (stream) await stopStream(context.getStream(stream));
      } catch {
        return false;
      }
      return false;
    }
    pending.delete(request);
    if (error) {
      entry.reject(peerError(error.message, error.code));
      return true;
    }
    try {
      if (entry.reader) {
        entry.reader.source = context.getStream(stream);
      } else if (stream) {
        await stopStream(context.getStream(stream));
        throw new Error('Unexpected peer stream');
      }
    } catch (cause) {
      entry.reject(cause);
      return false;
    }
    entry.resolve(result);
    return true;
  };

  proxy.register(CONTROL, { reply });

  const invoke = async (client, device, method, args, signal, reader) => {
    signal.throwIfAborted();
    const request = crypto.randomUUID();
    const entry = { client, reader, ...Promise.withResolvers() };
    const cancel = () => {
      Promise.resolve(
        client.emit(`${CONTROL}/cancel`, { device, request }),
      ).catch(() => {});
    };
    pending.set(request, entry);
    signal.addEventListener('abort', cancel, { once: true });
    try {
      await client.emit(`${CONTROL}/request`, {
        device,
        request,
        method,
        args,
      });
      return await waitForBinary(signal, entry.promise);
    } finally {
      pending.delete(request);
      signal.removeEventListener('abort', cancel);
    }
  };

  const download = async ({
    client,
    device,
    resource,
    destination,
    authorize,
    signal: abort,
    published,
    retainPartial,
    check,
  }) => {
    if (transfers >= MAX_ACTIVE) throw peerError('Peer is busy', 423);
    const timeout = AbortSignal.timeout(TRANSFER_MS);
    const signal = abort ? AbortSignal.any([abort, timeout]) : timeout;
    transfers++;
    let opened;
    try {
      const call = (method, args, reader) =>
        invoke(client, device, method, args, signal, reader);
      opened = await call('open', resource);
      if (!opened) return null;
      const { token, reference } = opened;
      const local = await destination(reference);
      const { namespace, digest } = local;
      const rule = { namespace, ids: [digest], write: true, sync: true };
      const access = Permissions.local([rule], { signal, resource: authorize });
      const readers = new Map();
      const api = {
        [UNIT]: {
          manifest: (args) => call('manifest', args),
          readRange: async (args) => {
            const reader = readers.get(args.streamId);
            if (!reader) throw new Error('Peer reader is unavailable');
            try {
              return await call('readRange', args, reader);
            } finally {
              readers.delete(args.streamId);
            }
          },
        },
      };
      const connection = {
        active: true,
        api,
        createReadable() {
          const id = crypto.randomUUID();
          const reader = {
            id,
            source: null,
            async *[Symbol.asyncIterator]() {
              yield* reader.source;
            },
            terminate: () => stopStream(reader.source),
          };
          readers.set(id, reader);
          return reader;
        },
      };
      const result = await storage.sync.download(reference, {
        unit: UNIT,
        connection,
        token,
        access,
        signal,
        destination: local,
        published,
        retainPartial,
      });
      await check?.();
      return result;
    } finally {
      if (opened?.token) {
        const cleanup = AbortSignal.timeout(1000);
        await invoke(
          client,
          device,
          'release',
          { token: opened.token },
          cleanup,
        ).catch(() => {});
      }
      transfers--;
    }
  };

  return { offer, download };
};

export { CONTROL, UNIT, createPeerTransfer };
