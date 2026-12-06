import { sha256Hex } from './hash.js';
import { MAX_FILE_SIZE } from './chat.js';
import { beginActivity } from './activity.js';

const DEFAULT_NAME = 'file';
const DEFAULT_MIME = 'application/octet-stream';
const STORED_CHANNEL = 'xxii:files';
const IMAGE = /^image\/(png|jpeg|gif|webp|avif|bmp|svg\+xml)$/;
const ACTIVITY_BYTES = 1024 * 1024;

let stored = null;
let fileWork = 0;
let connection = null;

const hasFileWork = () => fileWork > 0;

const withFileWork = async (run) => {
  fileWork++;
  try {
    return await run();
  } finally {
    fileWork--;
  }
};

const checksumOf = async (blob) => sha256Hex(await blob.arrayBuffer());

const bindAttachments = async (metacom) => {
  await metacom.load('chatfiles');
  connection = metacom;
};

const apiOf = () => {
  const api = connection?.api.chatfiles;
  if (!api) throw new Error('Attachment storage is unavailable');
  return api;
};

const trackedBlob = (blob, task, signal, onBytes) => {
  const total = blob.size;
  let sent = 0;
  let shown = -1;
  let reader = null;
  const report = () => {
    onBytes?.(sent);
    if (!task) return;
    const ratio = total > 0 ? Math.min(1, sent / total) : 0;
    const percent = Math.floor(ratio * 100);
    if (percent === shown) return;
    shown = percent;
    task.update({ progress: ratio });
  };
  const stop = () => reader?.cancel();
  signal?.addEventListener('abort', stop);
  return {
    name: blob.name,
    size: blob.size,
    type: blob.type,
    stream() {
      reader = blob.stream().getReader();
      return new ReadableStream({
        async pull(controller) {
          if (signal?.aborted) {
            await reader.cancel();
            const error = new DOMException(
              'The upload was canceled',
              'AbortError',
            );
            controller.error(error);
            return;
          }
          const next = await reader.read();
          if (next.done) {
            report();
            controller.close();
            return;
          }
          const chunk = next.value;
          sent += chunk.byteLength ?? chunk.length ?? 0;
          report();
          controller.enqueue(chunk);
        },
        cancel(reason) {
          return reader.cancel(reason);
        },
      });
    },
  };
};

const sendBlob = (client, blob, call, options = {}) =>
  withFileWork(async () => {
    const task = options.task ?? null;
    const onBytes = options.onBytes ?? null;
    const quiet = options.quiet === true;
    const owned = !quiet && task === null && blob.size >= ACTIVITY_BYTES;
    const control = new AbortController();
    const activity = owned
      ? beginActivity({
          title: blob.name || DEFAULT_NAME,
          detail: 'Uploading',
          progress: 0,
          cancel: () => control.abort(),
        })
      : task;
    const given = options.signal ?? null;
    const signal = given
      ? AbortSignal.any([given, control.signal])
      : control.signal;
    const tracked = activity !== null || onBytes !== null || given !== null;
    const source = tracked
      ? trackedBlob(blob, activity, signal, onBytes)
      : blob;
    try {
      const uploader = client.createBlobUploader(source);
      const results = await Promise.all([
        call(uploader.id),
        withFileWork(uploader.upload),
      ]);
      return results[0];
    } finally {
      if (owned) activity.finish();
    }
  });

const readBlob = (client, call, signal) =>
  withFileWork(async () => {
    signal?.throwIfAborted();
    const readable = client.createReadable();
    const stop = () => readable.terminate().catch(() => {});
    signal?.addEventListener('abort', stop, { once: true });
    try {
      const result = await Promise.all([readable.toBlob(), call(readable.id)]);
      signal?.throwIfAborted();
      return result[0];
    } catch (error) {
      await stop();
      throw error;
    } finally {
      signal?.removeEventListener('abort', stop);
    }
  });

const readFile = async ({ checksum, size, mime }) => {
  const { download, have } = apiOf();
  const known = await have({ files: [{ checksum, size }] });
  if (!known.includes(checksum)) return null;
  try {
    const blob = await readBlob(connection, (id) =>
      download({ id, checksum, size }),
    );
    if (blob.size !== size) throw new Error('Attachment size changed');
    return mime ? blob.slice(0, size, mime) : blob;
  } catch (error) {
    const code = error?.code ?? error?.message;
    if (code === 404 || error?.message === 'files/missing') return null;
    throw error;
  }
};

const isImage = (mime) => IMAGE.test(mime);

const imageSize = async (file) => {
  if (!isImage(file.type)) return {};
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return {};
  const { width, height } = bitmap;
  bitmap.close();
  return { width, height };
};

const writeFile = async (checksum, blob, expected, tracking = null) => {
  const { upload } = apiOf();
  await sendBlob(
    connection,
    blob,
    (id) => upload({ id, checksum, size: blob.size, expected }),
    tracking ?? {},
  );
  stored ??= new BroadcastChannel(STORED_CHANNEL);
  stored.postMessage(checksum);
};

const onFileStored = (listener) => {
  const channel = new BroadcastChannel(STORED_CHANNEL);
  channel.addEventListener('message', ({ data }) => listener(data));
  return channel;
};

const storeFile = async (file, expected, tracking = null) => {
  const bytes = file.recording ? file.slice(0, MAX_FILE_SIZE) : file;
  if (bytes.size !== file.size) throw new RangeError('Attachment is too large');
  const external = tracking?.task ?? null;
  const control = new AbortController();
  let task = external;
  if (task === null && file.size >= ACTIVITY_BYTES) {
    task = beginActivity({
      title: file.name || DEFAULT_NAME,
      detail: 'Preparing',
      progress: 0,
      cancel: () => control.abort(),
    });
  }
  const owned = external === null && task !== null;
  const given = tracking?.signal ?? null;
  const signal = given
    ? AbortSignal.any([given, control.signal])
    : control.signal;
  try {
    const checksum = await checksumOf(bytes);
    if (signal.aborted) {
      throw new DOMException('The upload was canceled', 'AbortError');
    }
    if (task) task.update({ detail: 'Uploading' });
    await writeFile(checksum, file, expected, { task, signal });
    const name = file.name || DEFAULT_NAME;
    const mime = file.type || DEFAULT_MIME;
    const dimensions = await imageSize(file);
    return { name, mime, size: file.size, checksum, ...dimensions };
  } finally {
    if (owned) task.finish();
  }
};

class SerialTask {
  #task = null;
  #onError = null;
  #isRunning = false;
  #isPending = false;

  constructor(task, onError) {
    this.#task = task;
    this.#onError = onError;
  }

  schedule() {
    this.#isPending = true;
    if (!this.#isRunning) this.#run();
  }

  async #run() {
    this.#isRunning = true;
    while (this.#isPending) {
      this.#isPending = false;
      await this.#task().catch(this.#onError);
    }
    this.#isRunning = false;
  }
}

export { isImage, storeFile, readFile, onFileStored };
export { bindAttachments, sendBlob, SerialTask };
export { hasFileWork, withFileWork };
