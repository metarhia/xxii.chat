import { openManifest, TAG_BYTES } from './file-manifest.js';
import { describe, activeOf } from './file-retention.js';
import { refOf, ENTITY } from './file-operation.js';

const PAGE = 256;
const MAX_REFS = 8192;

const decoder = new TextDecoder();

const chunkEntries = (manifest) => [
  ...new Set(manifest.chunks.map((entry) => entry.slice(0, 64))),
];

const createCatalog = (options) => {
  const { scope, query, blobs, keyring, skip = () => new Set() } = options;
  const { onManifest = () => {}, hasBody } = options;
  const opened = new Map();
  const rejected = new Set();

  const refs = async () => {
    const found = new Map();
    let after;
    while (found.size < MAX_REFS) {
      const page = await query({ entity: ENTITY, limit: PAGE, after });
      for (const item of page.items) {
        const ref = refOf(item.value);
        if (ref !== null && !skip().has(ref.manifest)) {
          found.set(ref.manifest, ref);
        }
      }
      if (!page.next) break;
      after = page.next;
    }
    return [...found.values()];
  };

  const open = async (ref) => {
    const known = opened.get(ref.manifest);
    if (known !== undefined) return known;
    if (rejected.has(ref.manifest)) return null;
    const bytes = await blobs.read(ref.manifest);
    if (bytes === null) return null;
    try {
      const text = decoder.decode(bytes);
      const id = ref.manifest;
      const result = await openManifest({ keyring, text, id });
      const { manifest } = result;
      const same = manifest.fileId === ref.fileId && manifest.rev === ref.rev;
      if (!same || manifest.scope !== scope) throw new Error('mismatch');
      opened.set(id, { manifest, id });
      onManifest(id, manifest);
      return opened.get(id);
    } catch {
      rejected.add(ref.manifest);
      return null;
    }
  };

  const load = async () => {
    const items = [];
    const pending = [];
    for (const ref of await refs()) {
      const found = await open(ref);
      if (found === null) pending.push(ref);
      else items.push(found);
    }
    const entries = items.map(({ manifest, id }) => describe(manifest, id));
    return { items, pending, entries };
  };

  const presence = (manifest, manifestId) => {
    const chunks = manifest.chunks.length;
    if (!hasBody(manifestId)) return { chunks, present: 0, bytes: 0 };
    const bytes = manifest.length + chunks * TAG_BYTES;
    return { chunks, present: chunks, bytes };
  };

  const viewOf = (manifest, manifestId) => {
    const { fileId, rev, length, at, media } = manifest;
    const { chunks, present, bytes } = presence(manifest, manifestId);
    const isComplete = present === chunks;
    const { name, mime, kind = 'file', ...rest } = media;
    return {
      fileId,
      rev,
      manifestId,
      state: manifest.state,
      name,
      mime,
      kind,
      ...rest,
      length,
      at,
      chunks,
      present,
      localBytes: bytes,
      complete: isComplete,
    };
  };

  const files = async () => {
    const { items, pending, entries } = await load();
    const active = activeOf(entries);
    const byId = new Map(items.map((item) => [item.id, item]));
    const views = [];
    for (const entry of active.values()) {
      if (entry.state !== 'final') continue;
      const { manifest, id } = byId.get(entry.manifestId);
      views.push(viewOf(manifest, id));
    }
    views.sort((a, b) => b.at - a.at || (a.fileId < b.fileId ? -1 : 1));
    return { files: views, pending, entries, items };
  };

  return { refs, open, load, files, presence, viewOf };
};

export { PAGE, MAX_REFS, chunkEntries, createCatalog };
