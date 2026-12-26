import { rangeOf, typeOf, dispositionOf } from './recording-files.js';

const PREFIX = '/protected-files/';
const ROUTE = /^\/protected-files\/([0-9a-f]{64})(?:\/([^/]*))?$/;
const INLINE =
  /^(audio|video)\/[a-z0-9.+-]+$|^image\/(png|jpeg|gif|webp|avif)$/;

const text = (status, body, extra = {}) =>
  new Response(body, {
    status,
    headers: { 'Content-Type': 'text/plain', ...extra },
  });

const later = () =>
  text(503, 'File content is not available yet', {
    'Retry-After': '30',
    'Cache-Control': 'no-store',
  });

const missing = async (service, route, error) => {
  const isGone = await service.isGone?.(route, error);
  return isGone ? text(404, 'Not found') : later();
};

const isProtectedFileUrl = (url, origin = globalThis.location?.origin) =>
  url.origin === origin && url.pathname.startsWith(PREFIX);

const nameOf = (text = '') => {
  try {
    return decodeURIComponent(text) || 'file';
  } catch {
    return 'file';
  }
};

const routeOf = (url) => {
  const found = ROUTE.exec(url.pathname);
  const chat = url.searchParams.get('chat');
  if (found === null || !chat) return null;
  const mime = url.searchParams.get('type') ?? '';
  const size = Number(url.searchParams.get('size') ?? 0);
  const operation = url.searchParams.get('op') ?? '';
  const name = nameOf(found[2]);
  return { chat, blob: found[1], name, mime, size, operation };
};

const headersOf = (view, url) => {
  const mime = typeOf(view.mime);
  const isInline = INLINE.test(mime) && !url.searchParams.has('download');
  const headers = new Headers({
    'Accept-Ranges': 'bytes',
    'Content-Type': isInline ? mime : 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': 'sandbox',
    'Cache-Control': 'no-store',
  });
  if (!isInline) headers.set('Content-Disposition', dispositionOf(view.name));
  return headers;
};

const streamOf = (iterator, first, request, waitUntil) => {
  let pending = first;
  const lifetime = Promise.withResolvers();
  waitUntil?.(lifetime.promise);
  let closing;
  let release;
  const close = () => {
    closing ??= Promise.resolve(iterator.return?.()).finally(() => {
      request.signal.removeEventListener('abort', release);
      lifetime.resolve();
    });
    return closing;
  };
  return new ReadableStream(
    {
      start(controller) {
        release = () => {
          controller.error(request.signal.reason);
          close().catch(() => {});
        };
        request.signal.addEventListener('abort', release, { once: true });
        if (request.signal.aborted) release();
      },
      async pull(controller) {
        try {
          let step = pending;
          pending = null;
          if (step === null) step = await iterator.next();
          if (closing) return;
          if (step.done) {
            controller.close();
            await close();
          } else {
            controller.enqueue(step.value);
          }
        } catch (error) {
          controller.error(error);
          await close();
        }
      },
      cancel: close,
    },
    { highWaterMark: 0 },
  );
};

const serveProtectedFile = async (
  request,
  url,
  service,
  { waitUntil } = {},
) => {
  const route = routeOf(url);
  if (route === null || service === null) return text(404, 'Not found');
  let view;
  try {
    view = await service.describe(route);
  } catch (error) {
    if (error?.code !== 'file/unavailable') return text(404, 'Not found');
    return missing(service, route, error);
  }
  const headers = headersOf(view, url);
  try {
    const local = await service.serveLocal?.(route, request, {
      contentType: headers.get('Content-Type'),
      waitUntil,
    });
    if (local !== undefined && local !== null && local.status !== 404) {
      headers.forEach((value, key) => local.headers.set(key, value));
      return local;
    }
  } catch {
    return text(404, 'Not found');
  }
  const range = rangeOf(request.headers.get('Range'), view.length);
  if (range.status === 416) {
    headers.set('Content-Range', `bytes */${view.length}`);
    return new Response(null, { status: 416, headers });
  }
  const length = range.end - range.start + 1;
  headers.set('Content-Length', `${view.length === 0 ? 0 : length}`);
  if (range.status === 206) {
    const total = `${range.start}-${range.end}/${view.length}`;
    headers.set('Content-Range', `bytes ${total}`);
  }
  if (request.method === 'HEAD' || view.length === 0) {
    return new Response(null, { status: range.status, headers });
  }
  const iterator = service.range(
    route,
    range.start,
    range.end + 1,
    request.signal,
  );
  try {
    const first = await iterator.next();
    const body = streamOf(iterator, first, request, waitUntil);
    return new Response(body, { status: range.status, headers });
  } catch (error) {
    await iterator.return?.();
    return missing(service, route, error);
  }
};

const fileUrlOf = (blob, name, chat, mime, size = 0, operation = '') => {
  const pathname = `${PREFIX}${blob}/${encodeURIComponent(name || 'file')}`;
  const query = new URLSearchParams({ chat, type: mime });
  if (size > 0) query.set('size', String(size));
  if (operation) query.set('op', operation);
  return `${pathname}?${query}`;
};

export { isProtectedFileUrl, routeOf, serveProtectedFile, fileUrlOf };
