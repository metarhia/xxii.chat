import { MAX_FILE_SIZE } from './chat.js';
import { sha256Hex } from './hash.js';
import { isHex64 } from './ids.js';

const TRANSFER_MS = 8_000;
const MAX_TRANSFERS = 4;
const RECHECK_BYTES = 1024 * 1024;

const validToken = (value) =>
  typeof value === 'string' && value.length > 0 && value.length <= 128;

const fileOf = (input) => {
  const { attachment, checksum, size } = input ?? {};
  if (
    !validToken(attachment) ||
    !isHex64(checksum) ||
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > MAX_FILE_SIZE
  ) {
    return null;
  }
  return { attachment, checksum, size };
};

const stop = async (stream) => {
  try {
    await stream.terminate();
  } catch {
    return;
  }
};

const matches = async (blob, file) => {
  if (blob?.size !== file.size) return false;
  const bytes = await blob.arrayBuffer();
  const checksum = await sha256Hex(bytes);
  return checksum === file.checksum;
};

const collect = async (stream, file, signal) => {
  const bytes = new Uint8Array(file.size);
  let size = 0;
  const cancel = () => stop(stream);
  signal.addEventListener('abort', cancel, { once: true });
  try {
    signal.throwIfAborted();
    for await (const chunk of stream) {
      signal.throwIfAborted();
      const count = chunk.byteLength;
      if (count === 0 || count > file.size - size) {
        throw new Error('Invalid hosted attachment length');
      }
      bytes.set(chunk, size);
      size += count;
    }
    signal.throwIfAborted();
    if (size === file.size) {
      const checksum = await sha256Hex(bytes);
      signal.throwIfAborted();
      if (checksum === file.checksum) return new Blob([bytes]);
    }
    throw new Error('Invalid hosted attachment checksum or length');
  } finally {
    signal.removeEventListener('abort', cancel);
    await stop(stream);
  }
};

const write = async (stream, blob, signal, check, confirm) => {
  const cancel = () => stop(stream);
  signal.addEventListener('abort', cancel, { once: true });
  let sinceCheck = 0;
  try {
    for await (const chunk of blob.stream()) {
      signal.throwIfAborted();
      check();
      if (sinceCheck >= RECHECK_BYTES) {
        await confirm();
        check();
        signal.throwIfAborted();
        sinceCheck = 0;
      }
      if (!stream.write(chunk)) await stream.drain();
      sinceCheck += chunk.byteLength;
    }
    await confirm();
    signal.throwIfAborted();
    check();
    await stream.end();
  } catch (error) {
    await stop(stream);
    throw error;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
};

const wait = async (signal, work) => {
  let cancel;
  const aborted = new Promise((resolve, reject) => {
    cancel = () => reject(signal.reason);
    if (signal.aborted) cancel();
    else signal.addEventListener('abort', cancel, { once: true });
  });
  try {
    return await Promise.race([work, aborted]);
  } finally {
    signal.removeEventListener('abort', cancel);
  }
};

const receive = async (client, file, signal, call) => {
  signal.throwIfAborted();
  const stream = client.createReadable();
  const payload = collect(stream, file, signal);
  payload.catch(() => {});
  try {
    const result = await wait(signal, call(stream.id));
    signal.throwIfAborted();
    return result?.size === file.size ? await payload : null;
  } finally {
    await stop(stream);
  }
};

export { TRANSFER_MS, MAX_TRANSFERS, validToken, fileOf };
export { matches, stop, collect, write, receive, wait };
