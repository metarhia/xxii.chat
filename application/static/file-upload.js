import { chunkEntries } from './file-catalog.js';
import { INVENTORY_BATCH } from './file-sources.js';

const DEFAULT_CONCURRENCY = 2;

const createUploader = (options) => {
  const { blobs, remote, concurrency = DEFAULT_CONCURRENCY } = options;
  const { report = () => {} } = options;

  const missingOn = async (scope, ids) => {
    const absent = [];
    for (let at = 0; at < ids.length; at += INVENTORY_BATCH) {
      const batch = ids.slice(at, at + INVENTORY_BATCH);
      const present = new Set(await remote.have(scope, batch));
      for (const id of batch) if (!present.has(id)) absent.push(id);
    }
    return absent;
  };

  const push = async (task) => {
    const { scope, manifest, manifestId, signal } = task;
    const wanted = [manifestId, ...chunkEntries(manifest)];
    const local = [...new Set(wanted)].filter((id) => blobs.has(id));
    const queue = await missingOn(scope, local);
    const result = { sent: 0, skipped: local.length - queue.length };
    result.failed = 0;
    result.state = 'complete';
    let isStopped = false;

    const worker = async () => {
      while (queue.length > 0 && !isStopped) {
        signal?.throwIfAborted();
        const id = queue.shift();
        try {
          const bytes = await blobs.read(id, { verify: false });
          signal?.throwIfAborted();
          if (bytes === null) throw new Error('Blob is gone');
          await remote.put(scope, id, bytes);
          result.sent++;
        } catch (error) {
          if (signal?.aborted) throw error;
          result.failed++;
          report(error);
          if (error?.code === 'protected/quota') {
            result.state = 'quota';
            isStopped = true;
          }
        }
      }
    };

    const workers = Array.from({ length: concurrency }, worker);
    await Promise.all(workers);
    signal?.throwIfAborted();
    const hasMissing = result.failed > 0 || queue.length > 0;
    if (hasMissing && result.state === 'complete') result.state = 'failed';
    return result;
  };

  return { push, missingOn };
};

export { DEFAULT_CONCURRENCY, createUploader };
