import { routeOf, rangeOf, dispositionOf } from './recording-files.js';

const NOT_FOUND = { status: 404, headers: { 'Content-Type': 'text/plain' } };

const notFound = () => new Response('Not found', NOT_FOUND);

const headersOf = (type, url) => {
  const headers = new Headers({
    'Accept-Ranges': 'bytes',
    'Content-Type': type,
    'Cache-Control': 'private, no-store',
  });
  if (url.searchParams.has('download')) {
    const name = url.searchParams.get('name') ?? 'recording';
    headers.set('Content-Disposition', dispositionOf(name));
  }
  return headers;
};

const streamOf = (source) => {
  const reader = source[Symbol.asyncIterator]();
  return new ReadableStream({
    async pull(controller) {
      try {
        const { done, value } = await reader.next();
        if (done) controller.close();
        else controller.enqueue(value);
      } catch (error) {
        controller.error(error);
      }
    },
    cancel: () => reader.return?.(),
  });
};

const serveRecording = async (request, url, resolve) => {
  const route = routeOf(url.pathname);
  if (!route || !['GET', 'HEAD'].includes(request.method)) return notFound();
  try {
    const source = await resolve(route.id, route.file, {
      preview: url.searchParams.get('preview') === '1',
    });
    if (!source) return notFound();
    const { size, mime, read } = source;
    const headers = headersOf(mime, url);
    const range = rangeOf(request.headers.get('Range'), size);
    if (range.status === 416) {
      headers.set('Content-Range', `bytes */${size}`);
      return new Response(null, { status: 416, headers });
    }
    const { start, end, status } = range;
    const length = Math.max(0, end - start + 1);
    headers.set('Content-Length', String(length));
    if (status === 206) {
      headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
    }
    const noBody = request.method === 'HEAD' || length === 0;
    const body = noBody ? null : streamOf(read(start, length, request.signal));
    return new Response(body, { status, headers });
  } catch {
    return notFound();
  }
};

const isRecordingUrl = (url) =>
  url.origin === self.location.origin &&
  url.pathname.startsWith('/recordings/');

export { isRecordingUrl, serveRecording };
