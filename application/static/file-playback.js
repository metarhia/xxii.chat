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

const streamOf = (iterator, first) => {
  let pending = first;
  return new ReadableStream({
    async pull(controller) {
      try {
        let step = pending;
        pending = null;
        if (step === null) step = await iterator.next();
        if (step.done) controller.close();
        else controller.enqueue(step.value);
      } catch (error) {
        controller.error(error);
      }
    },
    cancel: () => iterator.return?.(),
  });
};

const serveProtectedFile = async (request, url, service) => {
  const route = routeOf(url.pathname);
  if (route === null || service === null) return text(404, 'Not found');
  let view = null;
  try {
    ({ view } = await service.describe(route.fileId));
  } catch {
    return text(404, 'Not found');
  }
  const range = rangeOf(request.headers.get('Range'), view.length);
  const headers = headersOf(view, url);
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
    const body = streamOf(iterator, first);
    return new Response(body, { status: range.status, headers });
  } catch {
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
