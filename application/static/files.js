import { sha256Hex } from './hash.js';
import { MAX_FILE_SIZE } from './chat.js';

const DEFAULT_NAME = 'file';
const DEFAULT_MIME = 'application/octet-stream';
const STORED_CHANNEL = 'xxii:files';
const IMAGE = /^image\/(png|jpeg|gif|webp|avif|bmp|svg\+xml)$/;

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

const isFileLog = ({ deltas }) =>
  deltas.some((delta) => delta.entity === 'file');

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

const writeBlob = (stream, blob) =>
  withFileWork(async () => {
    for await (const chunk of blob.stream()) {
      if (!stream.write(chunk)) await stream.toPromise('drain');
    }
    stream.end();
  });

const sendBlob = (client, blob, call) =>
  withFileWork(async () => {
    const uploader = client.createBlobUploader(blob);
    const results = await Promise.all([
      call(uploader.id),
      withFileWork(uploader.upload),
    ]);
    return results[0];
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

const writeFile = async (checksum, blob, expected) => {
  const { upload } = apiOf();
  await sendBlob(connection, blob, (id) =>
    upload({ id, checksum, size: blob.size, expected }),
  );
  stored ??= new BroadcastChannel(STORED_CHANNEL);
  stored.postMessage(checksum);
};

const saveFile = async ({ checksum, size }, blob) => {
  const actual = blob.size === size ? await checksumOf(blob) : '';
  if (actual !== checksum) throw new Error('File does not match its checksum');
  await writeFile(checksum, blob);
};

const onFileStored = (listener) => {
  const channel = new BroadcastChannel(STORED_CHANNEL);
  channel.addEventListener('message', ({ data }) => listener(data));
  return channel;
};

const storeFile = async (file, expected) => {
  const bytes = file.recording ? file.slice(0, MAX_FILE_SIZE) : file;
  if (bytes.size !== file.size) throw new RangeError('Attachment is too large');
  const checksum = await checksumOf(bytes);
  await writeFile(checksum, file, expected);
  const name = file.name || DEFAULT_NAME;
  const mime = file.type || DEFAULT_MIME;
  const dimensions = await imageSize(file);
  return { name, mime, size: file.size, checksum, ...dimensions };
};

const localFiles = async (files) => {
  const { have } = apiOf();
  const found = new Set();
  for (let at = 0; at < files.length; at += 64) {
    const page = files.slice(at, at + 64);
    const known = await have({
      files: page.map(({ checksum, size }) => ({ checksum, size })),
    });
    for (const checksum of known) found.add(checksum);
  }
  return files.filter(({ checksum }) => found.has(checksum));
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

export {
  isImage,
  isFileLog,
  checksumOf,
  storeFile,
  readFile,
  saveFile,
  onFileStored,
};
export {
  bindAttachments,
  localFiles,
  writeBlob,
  sendBlob,
  readBlob,
  SerialTask,
};
export { hasFileWork, withFileWork };
