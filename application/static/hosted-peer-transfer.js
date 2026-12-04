import {
  MAX_TRANSFERS,
  TRANSFER_MS,
  collect,
  fileOf,
  receive,
  stop,
  validToken,
  wait,
  write,
} from './hosted-peer-files.js';

let sending = 0;
let receiving = 0;

const createHostedPeerTransfer = ({ browser, guard, store, report }) => {
  const pending = new Map();
  let host = null;
  let peer = null;

  const open = async (file, signal) => {
    const authorization = guard();
    if (!authorization) return null;
    const { fields, check } = authorization;
    const current = browser();
    const local = await wait(signal, store(check));
    if (!local?.fileGrant) return null;
    const input = { ...fields, ...file };
    const currentGrant = async () => {
      check();
      if (browser() !== current) throw new Error('Hosted file worker changed');
      const result = await wait(signal, local.fileGrant(input));
      check();
      return result;
    };
    const grant = await currentGrant();
    if (!grant) return null;
    const confirm = async () => {
      const next = await currentGrant();
      if (next?.version !== grant.version) {
        throw new Error('Hosted attachment authorization changed');
      }
    };
    const body = () =>
      receive(current, file, signal, (stream) =>
        local.fileGet({ ...input, stream }),
      );
    return { body, confirm, check };
  };

  const transferSignal = (signal) => {
    const link = guard();
    const timeout = AbortSignal.timeout(TRANSFER_MS);
    const signals = [timeout];
    if (link) signals.push(link.signal);
    if (signal) signals.push(signal);
    return AbortSignal.any(signals);
  };

  const provide = async (file, send) => {
    if (sending >= MAX_TRANSFERS) return null;
    sending++;
    const signal = transferSignal();
    try {
      const opened = await open(file, signal);
      if (!opened) return null;
      const blob = await opened.body();
      if (!blob) return null;
      await opened.confirm();
      signal.throwIfAborted();
      const { check, confirm } = opened;
      await send(blob, (stream) => write(stream, blob, signal, check, confirm));
      return { size: blob.size };
    } finally {
      sending--;
    }
  };

  const serveFile = async (args, context) => {
    const file = fileOf(args);
    if (!file || !validToken(args.stream)) return null;
    return provide(file, (blob, pump) => {
      const stream = context.createStream('attachment', blob.size, args.stream);
      return pump(stream);
    });
  };

  const finishReply = async (args, context) => {
    const id = args?.stream;
    const stream = validToken(id) ? context.getStream(id) : null;
    const entry = pending.get(args?.request);
    if (!entry || entry.received) {
      if (stream) await stop(stream);
      return false;
    }
    entry.received = true;
    if (!stream) {
      entry.resolve(null);
      return true;
    }
    try {
      const blob = await collect(stream, entry.file, entry.signal);
      entry.resolve(blob);
      return true;
    } catch (error) {
      entry.reject(error);
      return false;
    }
  };

  const reply = async (args) => {
    const file = fileOf(args);
    const { request } = args ?? {};
    const current = peer;
    if (!validToken(request) || !file || !current?.active) return;
    const remote = current.api.hostedpeer;
    if (!remote?.fileReply) return;
    const result = await provide(file, async (blob, pump) => {
      if (peer !== current) throw new Error('Hosted file peer changed');
      const stream = current.createStream('attachment', blob.size);
      const [accepted] = await Promise.all([
        remote.fileReply({ request, stream: stream.id }),
        pump(stream),
      ]);
      if (accepted !== true) throw new Error('Hosted attachment was rejected');
    });
    if (result === null && peer === current) {
      await remote.fileReply({ request });
    }
  };

  const onRequest = (args) => reply(args).catch(report);

  const broadcast = async (file, signal) => {
    const request = crypto.randomUUID();
    try {
      const payload = new Promise((resolve, reject) => {
        pending.set(request, {
          file,
          signal,
          resolve,
          reject,
          received: false,
        });
      });
      host.broadcast('hostedpeer/fileRequest', { ...file, request });
      return await wait(signal, payload);
    } finally {
      pending.delete(request);
    }
  };

  const download = async (source, signal) => {
    const file = fileOf({
      attachment: source?.id,
      checksum: source?.checksum,
      size: source?.size,
    });
    if (!file || receiving >= MAX_TRANSFERS || !guard()) return null;
    receiving++;
    try {
      const transfer = transferSignal(signal);
      const opened = await open(file, transfer);
      if (!opened) return null;
      let blob = null;
      if (peer?.active) {
        const remote = peer.api.hostedpeer;
        if (!remote?.fileGet) return null;
        blob = await receive(peer, file, transfer, (stream) =>
          remote.fileGet({ ...file, stream }),
        );
      } else if (host) {
        blob = await broadcast(file, transfer);
      }
      if (!blob) return null;
      await opened.confirm();
      transfer.throwIfAborted();
      return blob;
    } finally {
      receiving--;
    }
  };

  const serve = (server) => {
    host = server;
    return { fileGet: serveFile, fileReply: finishReply };
  };

  const join = (client) => {
    peer?.api.hostedpeer?.off('fileRequest', onRequest);
    peer = client;
    peer?.api.hostedpeer?.on('fileRequest', onRequest);
  };

  return { serve, join, download };
};

export { createHostedPeerTransfer };
