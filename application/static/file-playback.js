import { rangeOf, typeOf, dispositionOf } from './recording-files.js';

const PREFIX = '/protected-files/';
const ROUTE = /^\/protected-files\/([A-Za-z0-9_-]{22})(?:\/[^/]*)?$/;
const INLINE =
  /^(audio|video)\/[a-z0-9.+-]+$|^image\/(png|jpeg|gif|webp|avif)$/;

const text = (status, body, extra = {}) =>
  new Response(body, {
    status,
    headers: { 'Content-Type': 'text/plain', ...extra },
  });

const isProtectedFileUrl = (url, origin = globalThis.location?.origin) =>
  url.origin === origin && url.pathname.startsWith(PREFIX);

const routeOf = (pathname) => {
  const found = ROUTE.exec(pathname);
  return found === null ? null : { fileId: found[1] };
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
  const route = routeOf(url.pathname);
  if (route === null || service === null) return text(404, 'Not found');
  let view = null;
  try {
    ({ view } = await service.describe(route.fileId));
  } catch {
    return text(404, 'Not found');
  }
  const headers = headersOf(view, url);
  try {
    const local = await service.serveLocal?.(route.fileId, request, {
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
    route.fileId,
    range.start,
    range.end + 1,
    request.signal,
  );
  try {
    const first = await iterator.next();
    const body = streamOf(iterator, first, request, waitUntil);
    return new Response(body, { status: range.status, headers });
  } catch {
    await iterator.return?.();
    return text(503, 'File content is not available yet', {
      'Retry-After': '30',
      'Cache-Control': 'no-store',
    });
  }
};

const fileUrlOf = (fileId, name = 'file', conversation) => {
  const pathname = `${PREFIX}${fileId}/${encodeURIComponent(name)}`;
  if (conversation === undefined) return pathname;
  return `${pathname}?conversation=${encodeURIComponent(conversation)}`;
};

export { PREFIX, isProtectedFileUrl, routeOf, serveProtectedFile, fileUrlOf };
