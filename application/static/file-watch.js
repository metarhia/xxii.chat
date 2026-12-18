import { coded, fail, isCount, utf8 } from './canonical.js';
import { MAX_CHUNK, TAG_BYTES, blobIdOf } from './file-manifest.js';
import { entryOf, storedManifest } from './file-manifest.js';
import { verifyBlob } from './file-chunks.js';
import { MAX_DETAILS } from './file-details.js';
import { parseLink, parseChatUrl } from './file-links.js';
import { rangeOf } from './recording-files.js';

const PREFIX = '/watch-files/';
const ROUTE = /^\/watch-files\/([0-9a-f]{64})(?:\/([0-9a-f]{64}))?$/;
const WATCH = '/watch.html';
const RANGE = 'xxii:watch-range';
const MAX_BLOB = MAX_CHUNK + TAG_BYTES;
const DETAILS_LIMIT = Math.ceil(((MAX_DETAILS + TAG_BYTES) * 4) / 3) + 64;
const ASK_MS = 35000;
const MEDIA = /^(audio|video)\/[a-z0-9.+-]+$/;

const isWatchFileUrl = (url, origin = globalThis.location?.origin) =>
  url.origin === origin && url.pathname.startsWith(PREFIX);

const watchFileUrl = (blob, id = '') =>
  id ? `${PREFIX}${blob}/${id}` : `${PREFIX}${blob}`;

const pageOf = (client) => {
  if (client?.type !== 'window') return null;
  const url = new URL(client.url);
  if (url.pathname !== WATCH) return null;
  const link = parseLink(url.hash);
  if (!link) return parseChatUrl(url.search);
  const { blob, token, details } = link;
  return { blob, token, details };
};

const failure = (status, code) =>
  Response.json({ code }, { status, headers: { 'Cache-Control': 'no-store' } });

const headersOf = (mime) =>
  new Headers({
    'Accept-Ranges': 'bytes',
    'Content-Type': MEDIA.test(mime) ? mime : 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': 'sandbox',
    'Cache-Control': 'no-store',
  });

const readNode = (page, id, node, options) => {
  if (page.token) return node.linked(page.token, id, options);
  return node.get(page.chat, id, { ...options, operation: page.operation });
};

const readWatchBlob = async (page, id, node, cache, requested) => {
  const limit = id === page.details ? DETAILS_LIMIT : MAX_BLOB;
  let bytes = await cache?.read(id);
  if (!bytes && node) {
    const busy = new AbortController();
    const signal = requested
      ? AbortSignal.any([requested, busy.signal])
      : busy.signal;
    const onWait = () => busy.abort(coded('blob/busy'));
    bytes = await readNode(page, id, node, { limit, signal, onWait });
  }
  if (bytes?.length > limit) fail('protected/size');
  return bytes ?? null;
};

const serveBlob = async (request, page, id, node, cache) => {
  try {
    const bytes = await readWatchBlob(page, id, node, cache, request.signal);
    if (!bytes) return failure(404, 'file/unavailable');
    const type = 'application/octet-stream';
    const headers = { 'Content-Type': type, 'Cache-Control': 'no-store' };
    return new Response(bytes, { headers });
  } catch (error) {
    if (request.signal.aborted) throw error;
    return failure(503, error.code ?? 'file/unavailable');
  }
};

const ask = (port, message, signal) =>
  new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const pending = AbortSignal.any([signal, AbortSignal.timeout(ASK_MS)]);
    const settle = (done) => (value) => {
      pending.onabort = null;
      port.onmessage = null;
      done(value);
    };
    pending.onabort = () => settle(reject)(pending.reason);
    port.onmessage = ({ data }) => {
      if (data?.error) settle(reject)(new Error(data.error));
      else settle(resolve)(data);
    };
    try {
      port.postMessage(message);
    } catch (error) {
      settle(reject)(error);
    }
  });

const isStat = (stat) =>
  isCount(stat?.length) &&
  Number.isSafeInteger(stat.chunkSize) &&
  stat.chunkSize > 0 &&
  typeof stat.mime === 'string';

const streamOf = (port, signal, close, range) => {
  const { start, end, chunkSize } = range;
  let at = start;
  return new ReadableStream({
    async pull(controller) {
      try {
        const index = Math.floor(at / chunkSize);
        const urgent = at === start;
        const message = { type: 'read', index, urgent };
        const { bytes } = await ask(port, message, signal);
        const offset = at - index * chunkSize;
        const length = Math.min(bytes.byteLength - offset, end - at + 1);
        if (length <= 0) throw new Error('Incomplete chunk');
        controller.enqueue(new Uint8Array(bytes, offset, length));
        at += length;
        if (at <= end) return;
        close();
        controller.close();
      } catch (error) {
        close();
        controller.error(error);
      }
    },
    cancel: close,
  });
};

const connect = (request, page, client) => {
  const { port1: port, port2 } = new MessageChannel();
  const transfer = new AbortController();
  const { signal } = transfer;
  const close = () => {
    if (signal.aborted) return;
    transfer.abort();
    request.signal.removeEventListener('abort', close);
    try {
      port.postMessage({ type: 'cancel' });
    } finally {
      port.close();
    }
  };
  client.postMessage({ type: RANGE, blob: page.blob }, [port2]);
  request.signal.addEventListener('abort', close, { once: true });
  if (request.signal.aborted) close();
  return { port, signal, close };
};

const keepCopy = async (page, cache, channel, check) => {
  const { port, signal } = channel;
  const head = await ask(port, { type: 'manifest' }, signal);
  const { manifest, proof, details } = head;
  const bytes = await storedManifest(manifest, proof);
  const blob = await blobIdOf(bytes);
  if (blob !== page.blob) fail('file/manifest-id');
  const saved = new Set(await cache.saved());
  const keep = async (id, bytes) => {
    if (saved.has(id)) return;
    await check();
    signal.throwIfAborted();
    await cache.keep(id, bytes);
    saved.add(id);
    port.postMessage({ type: 'saved', id });
  };
  if (page.details) {
    const limit = proof ? DETAILS_LIMIT : MAX_DETAILS;
    if (typeof details !== 'string' || details.length > limit) {
      fail('file/details');
    }
    const data = utf8(details);
    const digest = await blobIdOf(data);
    if (data.length > limit || digest !== page.details) fail('file/details');
    await keep(page.details, data);
  }
  await keep(page.blob, bytes);
  for (let index = 0; index < manifest.chunks.length; index++) {
    const { id } = entryOf(manifest, index);
    if (saved.has(id)) continue;
    const message = { type: 'chunk', index };
    const chunk = await ask(port, message, signal);
    await verifyBlob(manifest, index, chunk.bytes, Boolean(proof));
    await keep(id, chunk.bytes);
  }
  return [...saved];
};

const save = (request, page, client, cache, check, waitUntil) => {
  const channel = connect(request, page, client);
  const run = async (controller) => {
    let result;
    try {
      const saved = await keepCopy(page, cache, channel, check);
      result = { saved };
    } catch (error) {
      const full = error.name === 'QuotaExceededError';
      result = { code: full ? 'file/quota' : 'file/unavailable' };
    }
    const { signal } = channel;
    if (signal.aborted) return void controller.error(signal.reason);
    channel.close();
    controller.enqueue(utf8(JSON.stringify(result)));
    controller.close();
  };
  const body = new ReadableStream({
    start(controller) {
      const task = run(controller);
      waitUntil?.(task);
      return task;
    },
    cancel: channel.close,
  });
  return new Response(body, { headers: { 'Cache-Control': 'no-store' } });
};

const serveRange = async (request, page, client, local) => {
  const { port, signal, close } = connect(request, page, client);
  try {
    const stat = await ask(port, { type: 'stat' }, signal);
    if (!isStat(stat)) throw new Error('Invalid file');
    const headers = headersOf(stat.mime);
    const contentType = headers.get('Content-Type');
    const cached = await local?.(page, request, { contentType });
    if (cached) {
      close();
      headers.forEach((value, key) => cached.headers.set(key, value));
      return cached;
    }
    const { length, chunkSize } = stat;
    const asked = request.headers.get('Range');
    const { status, start, end } = rangeOf(asked, length);
    if (status === 416) {
      close();
      headers.set('Content-Range', `bytes */${length}`);
      return new Response(null, { status, headers });
    }
    if (status === 206) {
      headers.set('Content-Range', `bytes ${start}-${end}/${length}`);
    }
    headers.set('Content-Length', String(length === 0 ? 0 : end - start + 1));
    if (request.method === 'HEAD' || length === 0) {
      close();
      return new Response(null, { status, headers });
    }
    const body = streamOf(port, signal, close, { start, end, chunkSize });
    return new Response(body, { status, headers });
  } catch {
    close();
    return failure(503, 'file/unavailable');
  }
};

const serveWatchFile = async (request, url, options) => {
  const { clientId, nodeBlobs, local, watch, clients = self.clients } = options;
  const found = ROUTE.exec(url.pathname);
  const client = clientId ? await clients.get(clientId) : null;
  const page = pageOf(client);
  if (!found || !page || page.blob !== found[1]) {
    return failure(404, 'file/unavailable');
  }
  const [, , id] = found;
  const { method } = request;
  if (!id && url.search === '?copy') {
    const address = client.url;
    const cache = await watch?.(page);
    const check = async () => {
      const current = await clients.get(clientId);
      if (current?.url !== address) fail('file/unavailable');
    };
    if (cache && method === 'POST') {
      return save(request, page, client, cache, check, options.waitUntil);
    }
    if (cache && method === 'DELETE') {
      await check();
      await cache.remove();
    } else if (method !== 'GET') {
      return failure(405, 'file/unavailable');
    }
    const saved = cache ? await cache.saved() : [];
    const headers = { 'Cache-Control': 'no-store' };
    return Response.json({ saved }, { headers });
  }
  if (method !== 'GET' && method !== 'HEAD') {
    return failure(405, 'file/unavailable');
  }
  if (!id) return serveRange(request, page, client, local);
  return serveBlob(request, page, id, nodeBlobs, await watch?.(page));
};

export { RANGE, isWatchFileUrl, watchFileUrl };
export { readWatchBlob, serveWatchFile };
