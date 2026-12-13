import { sendBytes, stopStream, waitForBinary } from './binary-io.js';
import { CONTROL, UNIT } from './peer-transfer.js';

const MAX_PENDING = 16;
const TRANSFER_MS = 20_000;
const METHODS = new Set(['open', 'manifest', 'readRanges', 'release']);

const errorOf = (error) => ({ message: error.message, code: error.code });

const streamLength = (source) => {
  const size = source?.size;
  if (!Number.isSafeInteger(size) || size < 1) {
    throw new Error('Invalid peer range stream length');
  }
  return size;
};

const withInput = async (connection, invoke, signal, use, options) => {
  const stream = connection.createReadable(options);
  const call = invoke(stream.id);
  call.catch(() => {});
  try {
    const chunks = stream[Symbol.asyncIterator]();
    const failed = call.then(() => new Promise(() => {}));
    const first = await waitForBinary(
      signal,
      Promise.race([chunks.next(), failed]),
    );
    if (first.done) throw new Error('Peer range stream is empty');
    const source = {
      size: streamLength(stream),
      async *[Symbol.asyncIterator]() {
        yield first.value;
        yield* { [Symbol.asyncIterator]: () => chunks };
      },
    };
    await use(undefined, source);
    return await waitForBinary(signal, call);
  } finally {
    await stopStream(stream);
  }
};

const send = async (target, source, signal, check) => {
  try {
    await sendBytes(target, source, {
      length: streamLength(source),
      signal,
      check,
      finish: check,
    });
  } finally {
    await stopStream(target);
  }
};

const createPeerTransferLink = ({
  principal,
  browser,
  report,
  openResource,
  onRead,
  protect = true,
}) => {
  const sealed = { protect };
  const pending = new Map();
  const active = new Map();
  const grants = new Map();
  let host = null;
  let peer = null;

  const lease = () => {
    const found = principal();
    const worker = browser();
    if (!found || !worker?.active) throw new Error('Peer transfer is offline');
    const { deviceId: device, userId, sessionId: session } = found;
    const check = () => {
      if (principal() !== found || browser() !== worker) {
        throw new Error('Peer transfer authorization changed');
      }
    };
    return { worker, device, userId, session, check };
  };

  const open = async (args, authorized) => {
    const { worker, device, userId, session, check } = authorized;
    if (openResource) return openResource(args, worker);
    const units = { hosted: 'hostedpeerstore', protected: 'peerfiles' };
    const kind = args?.kind;
    if (!Object.hasOwn(units, kind)) throw new Error('Invalid peer resource');
    const unit = units[kind];
    if (!worker.api[unit]) await worker.load(unit);
    check();
    return worker.api[unit].openTransfer({ ...args, device, userId, session });
  };

  const forget = (token, grant) => {
    if (grants.get(token) !== grant) return;
    grants.delete(token);
    clearTimeout(grant.timer);
  };

  const release = (worker, token) =>
    worker.api[UNIT]?.release({ token }).catch(() => {});

  const serveLocal = async ({ method, args }, signal, use) => {
    if (!METHODS.has(method)) throw new Error('Invalid peer transfer method');
    const authorized = lease();
    const { worker, check } = authorized;
    if (!worker.api[UNIT]) await worker.load(UNIT);
    check();
    if (method === 'open') {
      const result = await open(args, authorized);
      try {
        check();
      } catch (error) {
        if (result?.token) await release(worker, result.token);
        throw error;
      }
      if (result) {
        const { token } = result;
        const grant = {
          worker,
          check,
          timer: setTimeout(() => forget(token, grant), TRANSFER_MS),
        };
        grants.set(token, grant);
      }
      return use(result);
    }
    const { token } = args ?? {};
    const grant = grants.get(token);
    if (grant?.worker !== worker) {
      throw Object.assign(new Error('Invalid peer grant'), { code: 403 });
    }
    grant.check();
    const invoke = worker.api[UNIT][method];
    if (method === 'release') {
      try {
        return use(await invoke(args));
      } finally {
        forget(token, grant);
      }
    }
    if (method === 'manifest') return use(await invoke(args));
    return withInput(
      worker,
      (streamId) => invoke({ ...args, streamId }),
      signal,
      async (result, source) => {
        await use(result, source, check);
        onRead?.(source.size);
      },
    );
  };

  const serve = (server) => {
    host = server;
    host.register(CONTROL, {
      request: async (frame, context) => {
        const signal = AbortSignal.timeout(TRANSFER_MS);
        const { check } = lease();
        const accepted = Promise.withResolvers();
        serveLocal(frame, signal, async (result, source) => {
          if (!source) return void accepted.resolve(result);
          const { stream } = frame;
          const target = context.createStream(
            UNIT,
            streamLength(source),
            stream,
          );
          accepted.resolve(result);
          await send(target, source, signal, check);
        }).catch(accepted.reject);
        return accepted.promise;
      },
      reply: async ({ request, result, error, stream }, context) => {
        const exact = pending.get(request);
        if (!exact) {
          if (stream) await stopStream(context.getStream(stream));
          return false;
        }
        if (error) {
          exact.reject(error);
          return true;
        }
        exact.resolve({
          result,
          source: stream ? context.getStream(stream) : null,
        });
        return true;
      },
    });
  };

  const forward = async (connection, reply, transfer, options) => {
    const { result, source, signal, check } = transfer;
    if (!source) return reply({ result });
    const target = connection.createStream(UNIT, streamLength(source), options);
    return Promise.all([
      reply({ result, stream: target.id }),
      send(target, source, signal, check),
    ]);
  };

  const onRequest = (frame) => {
    const current = peer;
    if (!current) return;
    const signal = AbortSignal.timeout(TRANSFER_MS);
    const reply = (data) =>
      current.api[CONTROL].reply({ request: frame.request, ...data });
    serveLocal(frame, signal, (result, source, check) =>
      forward(current, reply, { result, source, signal, check }, sealed),
    )
      .catch((error) => reply({ error: errorOf(error) }))
      .catch(report);
  };

  const remote = async (frame, signal, use) => {
    if (host) {
      const status = Promise.withResolvers();
      pending.set(frame.request, status);
      try {
        host.broadcast(`${CONTROL}/request`, frame);
        const { result, source } = await waitForBinary(signal, status.promise);
        try {
          return await use(result, source);
        } finally {
          if (source) await stopStream(source);
        }
      } finally {
        pending.delete(frame.request);
      }
    }
    if (!peer?.active) throw new Error('Peer transfer is offline');
    const call = peer.api[CONTROL].request;
    if (frame.method !== 'readRanges') {
      return use(await waitForBinary(signal, call(frame)));
    }
    const invoke = (stream) => call({ ...frame, stream });
    return withInput(peer, invoke, signal, use, sealed);
  };

  const request = async (frame) => {
    const { worker, device, check } = lease();
    if (
      frame.device !== device ||
      active.size >= MAX_PENDING ||
      active.has(frame.request) ||
      !METHODS.has(frame.method)
    ) {
      return false;
    }
    const controller = new AbortController();
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(TRANSFER_MS),
    ]);
    active.set(frame.request, controller);
    const reply = (data) =>
      worker.api[CONTROL].reply({ request: frame.request, ...data });
    try {
      return await remote(frame, signal, (result, source) => {
        check();
        return forward(worker, reply, { result, source, signal, check });
      });
    } catch (error) {
      return await reply({ error: errorOf(error) });
    } finally {
      active.delete(frame.request);
    }
  };

  const cancel = ({ request }) => active.get(request)?.abort();
  const close = () => {
    for (const controller of active.values()) controller.abort();
    for (const [token, grant] of grants) {
      forget(token, grant);
      release(grant.worker, token);
    }
    peer?.api[CONTROL]?.off('request', onRequest);
    peer = null;
  };
  const join = (client) => {
    close();
    peer = client;
    peer.api[CONTROL].on('request', onRequest);
  };

  return { serve, join, request, cancel, close };
};

export { CONTROL, createPeerTransferLink };
