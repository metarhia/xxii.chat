import { untilAborted } from './metautil.js';
import { sendBytes, stopStream } from './binary-io.js';
import { fileLease, TRANSFER_MS } from './peer-file-link.js';
import { CONTROL, UNIT } from './peer-transfer.js';

const MAX_ACTIVE = 16;

const checkLease = (lease, signal) => {
  signal.throwIfAborted();
  if (!lease.current()) throw new Error('Peer transfer authorization changed');
};

const relay = async (connection, unit, args, options, forward) => {
  const { peerId, signal } = options;
  const sealed = peerId ? { peerId, protect: true } : undefined;
  const source = connection.createReadable(sealed);
  const copy = async () => {
    const chunks = source[Symbol.asyncIterator]();
    const first = await chunks.next();
    signal.throwIfAborted();
    const { size } = source;
    if (first.done || !Number.isSafeInteger(size) || size < 1) {
      throw new Error('Invalid peer range stream length');
    }
    async function* bytes() {
      yield first.value;
      yield* chunks;
    }
    await forward(size, bytes());
  };
  try {
    const input = { ...args, streamId: source.id };
    const call = connection.call(unit, 'readRanges', input, options);
    await untilAborted(Promise.all([call, copy()]), signal);
  } finally {
    await stopStream(source);
  }
};

const send = (stream, source, length, lease, signal) => {
  const check = () => checkLease(lease, signal);
  return sendBytes(stream, source, { length, signal, check, finish: check });
};

const createPeerTransferLink = (link) => {
  const active = new Map();
  const grants = new Map();

  const forget = (token) => {
    clearTimeout(grants.get(token)?.timer);
    grants.delete(token);
  };

  const release = (worker, token) =>
    worker.call(UNIT, 'release', { token }).catch(() => {});

  const open = async (args, { signal }) => {
    if (args?.kind !== 'protected') throw new Error('Invalid peer resource');
    const lease = fileLease(link);
    if (!lease) throw new Error('Peer transfer is offline');
    const { worker, device, userId, session } = lease;
    const input = { ...args, device, userId, session };
    const options = { signal, timeout: TRANSFER_MS };
    const result = await worker.call(
      'peerfiles',
      'openTransfer',
      input,
      options,
    );
    if (!result) return null;
    const { token } = result;
    try {
      checkLease(lease, signal);
    } catch (error) {
      await release(worker, token);
      throw error;
    }
    const timer = setTimeout(() => forget(token), TRANSFER_MS);
    grants.set(token, { lease, timer });
    return result;
  };

  const serve = (method) => async (args, context) => {
    const { token, streamId } = args ?? {};
    const grant = grants.get(token);
    if (!grant) {
      throw Object.assign(new Error('Invalid peer grant'), { code: 403 });
    }
    const { lease } = grant;
    const { worker } = lease;
    const signal = AbortSignal.any([
      context.signal,
      AbortSignal.timeout(TRANSFER_MS),
    ]);
    checkLease(lease, signal);
    const options = { signal, timeout: TRANSFER_MS };
    if (method === 'release') forget(token);
    if (method !== 'readRanges') {
      const result = await worker.call(UNIT, method, args, options);
      checkLease(lease, signal);
      return result;
    }
    return relay(worker, UNIT, args, options, (size, source) => {
      checkLease(lease, signal);
      const target = context.createStream(UNIT, size, streamId);
      return send(target, source, size, lease, signal);
    });
  };

  const methods = {
    open,
    manifest: serve('manifest'),
    readRanges: serve('readRanges'),
    release: serve('release'),
  };

  const request = async ({ request, device, method, args }) => {
    const lease = fileLease(link);
    if (
      !lease ||
      lease.device !== device ||
      active.size >= MAX_ACTIVE ||
      active.has(request) ||
      typeof method !== 'string' ||
      !Object.hasOwn(methods, method)
    ) {
      return false;
    }
    const { worker } = lease;
    const controller = new AbortController();
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(TRANSFER_MS),
    ]);
    const options = { signal, timeout: TRANSFER_MS, peerId: device };
    const reply = (data) => worker.call(CONTROL, 'reply', { request, ...data });
    let target;
    active.set(request, controller);
    try {
      if (method !== 'readRanges') {
        const result = await link.peer.call(CONTROL, method, args, options);
        checkLease(lease, signal);
        return reply({ result });
      }
      await relay(link.peer, CONTROL, args, options, (size, source) => {
        checkLease(lease, signal);
        target = worker.createStream(UNIT, size);
        return Promise.all([
          reply({ stream: target.id }),
          send(target, source, size, lease, signal),
        ]);
      });
      return true;
    } catch (error) {
      controller.abort();
      if (target) {
        await stopStream(target);
        return false;
      }
      return reply({ error: { message: error.message, code: error.code } });
    } finally {
      active.delete(request);
    }
  };

  const cancel = ({ request }) => active.get(request)?.abort();
  const close = () => {
    for (const controller of active.values()) controller.abort();
    for (const [token, { lease }] of grants) {
      forget(token);
      release(lease.worker, token);
    }
  };

  return { methods, request, cancel, close };
};

export { CONTROL, createPeerTransferLink };
