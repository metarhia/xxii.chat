import { beginActivity } from './activity.js';
import { textError } from './coded-error.js';
import { t } from './locale.js';

const DEFAULT_NAME = 'chat.files.default';
const IMAGE = /^image\/(png|jpeg|gif|webp|avif)$/;
const ACTIVITY_BYTES = 1024 * 1024;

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

const bindAttachments = async (metacom) => {
  await metacom.load('chatfiles');
  connection = metacom;
};

const apiOf = () => {
  const api = connection?.api.chatfiles;
  if (!api) {
    throw textError('error.chat.attachments');
  }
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
              t('error.chat.uploadCanceled'),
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
          title: blob.name || t(DEFAULT_NAME),
          detail: t('chat.files.uploading'),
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
    if (blob.size !== size) {
      throw textError('error.chat.attachmentSize');
    }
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

export { isImage, imageSize, readFile };
export { bindAttachments, sendBlob };
export { hasFileWork, withFileWork };
