import { coded, unb64u } from './canonical.js';
import { KEY_BYTES, TAG_BYTES } from './file-manifest.js';
import { chunkIdsOf, chunkLength } from './file-manifest.js';
import { manifestProof, openManifest } from './file-manifest.js';
import { openChunk } from './file-chunks.js';
import { openDetails } from './file-details.js';
import { createFileSwarm, NODE_MS, timeFor } from './file-swarm.js';
import { watchFileUrl } from './file-watch.js';
import { textError } from './coded-error.js';

const decoder = new TextDecoder();

const budgetOf = (video) => {
  const { buffered, currentTime } = video;
  for (let at = 0; at < buffered.length; at++) {
    const end = buffered.end(at);
    const isHere = buffered.start(at) <= currentTime && currentTime <= end;
    if (isHere) return Math.max(0, (end - currentTime) * 1000);
  }
  return 0;
};

const codeOf = async (response) => {
  const answer = await response.json().catch(() => null);
  const code = answer?.code;
  return typeof code === 'string' ? code : 'file/unavailable';
};

const posterOf = async ({ key, ...page }, files) => {
  const id = page.details;
  if (!id) return null;
  const text = await files.details(page);
  if (!text) return null;
  const fileKey = key ? unb64u(key, KEY_BYTES) : null;
  const { poster } = await openDetails({ fileKey, text, id });
  return poster ? unb64u(poster) : null;
};

const createViewer = async (options) => {
  const { page, fetch = globalThis.fetch, budget = () => 0 } = options;
  const { give = true, announce, onDrop, onProgress = () => {} } = options;
  const fileKey = page.key ? unb64u(page.key, KEY_BYTES) : null;

  const blobOf = async (id, signal) => {
    const response = await fetch(watchFileUrl(page.blob, id), { signal });
    if (!response.ok) throw coded(await codeOf(response));
    const buffer = await response.arrayBuffer();
    return new Uint8Array(buffer);
  };

  const textOf = async (id) => {
    const bytes = await blobOf(id);
    return decoder.decode(bytes);
  };

  const manifestText = await textOf(page.blob);
  const opened = await openManifest({
    fileKey,
    text: manifestText,
    id: page.blob,
  });
  const { manifest } = opened;
  const detailsText = page.details ? await textOf(page.details) : '';
  const details = page.details
    ? await openDetails({ fileKey, text: detailsText, id: page.details })
    : null;
  const ids = chunkIdsOf(manifest);
  const closing = new AbortController();
  let saving = false;
  let saved = new Set();
  const copy = async (method) => {
    const path = `${watchFileUrl(page.blob)}?copy`;
    const response = await fetch(path, { method, signal: closing.signal });
    if (!response.ok) throw coded(await codeOf(response));
    const result = await response.json();
    if (result.code) throw coded(result.code);
    saved = new Set(result.saved);
  };
  await copy('GET');

  const keep = async () => {
    saving = true;
    try {
      await copy('POST');
    } catch (error) {
      await copy('GET').catch(() => {});
      throw error;
    } finally {
      saving = false;
    }
  };

  const progress = () => {
    const stored = ids.filter((id) => saved.has(id)).length;
    const ready =
      saved.has(page.blob) && (!page.details || saved.has(page.details));
    const complete = ready && stored === ids.length;
    return { stored, complete, started: saved.size > 0 };
  };

  const tag = fileKey ? TAG_BYTES : 0;
  const sizes = (index) => chunkLength(manifest, index) + tag;
  const swarm = createFileSwarm({
    ids,
    cached: (index) => saved.has(ids[index]),
    node: (index, id, signal) => blobOf(id, signal),
    give,
    announce,
    onDrop,
    sizes,
  });
  const stat = {
    length: manifest.length,
    chunkSize: manifest.chunkSize,
    mime: details?.mime ?? '',
  };

  const read = async (index, urgent, signal) => {
    const wait = urgent ? 0 : budget();
    const bytes = await swarm.get(index, { signal, budget: wait });
    return openChunk({ fileKey, manifest, index, bytes });
  };

  const answer = async (port, data, signal) => {
    if (data?.type === 'stat') return void port.postMessage(stat);
    if (saving && data?.type === 'manifest') {
      const proof = await manifestProof(fileKey, manifestText);
      return void port.postMessage({ manifest, proof, details: detailsText });
    }
    if (saving && data?.type === 'chunk') {
      const { index } = data;
      const budget = NODE_MS + timeFor(sizes(index));
      const bytes = await swarm.get(index, { signal, budget });
      await openChunk({ fileKey, manifest, index, bytes });
      const copy = bytes.slice();
      return void port.postMessage({ bytes: copy }, [copy.buffer]);
    }
    if (saving && data?.type === 'saved') {
      saved.add(data.id);
      return void onProgress();
    }
    if (data?.type !== 'read') throw textError('error.watch.invalidRequest');
    const plaintext = await read(data.index, data.urgent === true, signal);
    if (signal.aborted) return;
    const { buffer } = plaintext.slice();
    port.postMessage({ bytes: buffer }, [buffer]);
  };

  const serve = (port) => {
    const stop = new AbortController();
    port.onmessage = ({ data }) => {
      if (data?.type === 'cancel') {
        stop.abort();
        port.close();
        return;
      }
      answer(port, data, stop.signal).catch((error) => {
        if (!stop.signal.aborted) port.postMessage({ error: error.message });
      });
    };
  };

  const close = () => {
    closing.abort();
    swarm.close();
  };

  return {
    manifest,
    details,
    swarm,
    stat,
    sizes,
    serve,
    keep,
    remove: () => copy('DELETE'),
    get copy() {
      return progress();
    },
    close,
  };
};

export { budgetOf, posterOf, createViewer };
