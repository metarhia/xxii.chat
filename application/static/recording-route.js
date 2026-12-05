import { routeOf, dispositionOf } from './recording-files.js';

const NOT_FOUND = { status: 404, headers: { 'Content-Type': 'text/plain' } };

const notFound = () => new Response('Not found', NOT_FOUND);

const serveRecording = async (request, url, resolve, { waitUntil } = {}) => {
  const route = routeOf(url.pathname);
  if (!route || !['GET', 'HEAD'].includes(request.method)) return notFound();
  try {
    const source = await resolve(route.id, route.file, {
      preview: url.searchParams.get('preview') === '1',
    });
    if (!source) return notFound();
    const response = await source.serve(request, waitUntil);
    if (response.ok && url.searchParams.has('download')) {
      const name = url.searchParams.get('name') ?? 'recording';
      response.headers.set('Content-Disposition', dispositionOf(name));
    }
    return response;
  } catch {
    return notFound();
  }
};

const isRecordingUrl = (url) =>
  url.origin === self.location.origin &&
  url.pathname.startsWith('/recordings/');

export { isRecordingUrl, serveRecording };
