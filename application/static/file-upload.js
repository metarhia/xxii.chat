import { chunkEntries } from './file-catalog.js';
import { INVENTORY_BATCH } from './file-sources.js';
import { waitForBinary } from './binary-io.js';
import { delay } from './metautil.js';

const DEFAULT_CONCURRENCY = 2;
const RETRY_DELAY = 250;
const RETRYABLE = new Set([
  'EAGAIN',
  'EBUSY',
  'ECONNRESET',
  'ETIMEDOUT',
  408,
  423,
  429,
  502,
  503,
  504,
]);

const isLimit = (error) =>
  error?.status === 413 || error?.code === 413 || error?.code === 'ELIMIT';

const isPaced = (error) => error?.status === 429 || error?.code === 429;

const isQuota = (error) => error?.code === 'protected/quota' || isLimit(error);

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
    const wanted = [...new Set([manifestId, ...chunkEntries(manifest)])];
    const queue = await missingOn(scope, wanted);
    const result = { sent: 0, skipped: wanted.length - queue.length };
    result.failed = 0;
    result.busy = 0;
    result.state = 'complete';
    let isStopped = false;
    const retry = [];

    const worker = async (pending, allowRetry) => {
      while (pending.length > 0 && !isStopped) {
        signal?.throwIfAborted();
        const id = pending.shift();
        try {
          const bytes = await blobs.read(id, { verify: false });
          signal?.throwIfAborted();
          if (bytes === null) throw new Error('Blob is gone');
          await remote.put(scope, id, bytes, signal);
          result.sent++;
        } catch (error) {
          if (signal?.aborted) throw error;
          report(error);
          if (
            allowRetry &&
            (RETRYABLE.has(error?.code) ||
              RETRYABLE.has(error?.status) ||
              isLimit(error) ||
              error?.name === 'TimeoutError')
          ) {
            retry.push(id);
            continue;
          }
          if (isPaced(error)) {
            result.busy++;
            continue;
          }
          result.failed++;
          if (isQuota(error)) {
            result.state = 'quota';
            isStopped = true;
          }
        }
      }
    };

    const send = (ids, allowRetry) =>
      Promise.all(
        Array.from({ length: concurrency }, () => worker(ids, allowRetry)),
      );
    await send(queue, true);
    if (retry.length && !isStopped) {
      signal?.throwIfAborted();
      await waitForBinary(signal, delay(RETRY_DELAY));
      const absent = await missingOn(scope, retry);
      result.skipped += retry.length - absent.length;
      await send(absent, false);
    }
    signal?.throwIfAborted();
    const hasMissing = result.failed > 0 || queue.length > 0;
    if (hasMissing && result.state === 'complete') result.state = 'failed';
    if (result.busy > 0 && result.state === 'complete') result.state = 'busy';
    return result;
  };

  return { push, missingOn };
};

export { DEFAULT_CONCURRENCY, createUploader };
