import { fail } from './canonical.js';
import { entryOf, fileKeyText, openManifest } from './file-manifest.js';

const OPENED_BYTES = 8 * 1024 * 1024;
const CHUNKS = 65_536;

const remember = (map, key, value, limit) => {
  map.delete(key);
  map.set(key, value);
  while (map.size > limit) map.delete(map.keys().next().value);
};

const isSameKey = (a, b) =>
  a === b || (a !== null && b !== null && fileKeyText(a) === fileKeyText(b));

const openWith = async (fileKey, text, blob) => {
  try {
    return await openManifest({ fileKey, text, id: blob });
  } catch (error) {
    if (error?.code === 'file/manifest-decrypt') fail('file/no-key');
    throw error;
  }
};

const createCatalog = () => {
  const opened = new Map();
  const chunks = new Map();
  let bytes = 0;

  const drop = (blob) => {
    const known = opened.get(blob);
    if (!known) return;
    opened.delete(blob);
    bytes -= known.bytes;
  };

  const keep = (blob, found) => {
    drop(blob);
    opened.set(blob, found);
    bytes += found.bytes;
    for (const oldest of opened.keys()) {
      if (bytes <= OPENED_BYTES || oldest === blob) break;
      drop(oldest);
    }
  };

  const index = (blob, manifest) => {
    for (let at = 0; at < manifest.chunks.length; at++) {
      const { id } = entryOf(manifest, at);
      remember(chunks, id, { blob, index: at }, CHUNKS);
    }
  };

  const get = (blob, fileKey = null) => {
    const known = opened.get(blob);
    if (!known) return null;
    if (!isSameKey(known.fileKey, fileKey)) fail('file/no-key');
    keep(blob, known);
    return known;
  };

  const open = async (blob, text, fileKey = null) => {
    const known = get(blob, fileKey);
    if (known) return known;
    const { manifest } = await openWith(fileKey, text, blob);
    const found = { manifest, fileKey, bytes: text.length };
    keep(blob, found);
    index(blob, manifest);
    return found;
  };

  const chunk = (id) => chunks.get(id) ?? null;

  return { get, open, chunk, forget: drop };
};

export { createCatalog };
