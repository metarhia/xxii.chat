import { fsi } from './globalstorage.js';
import { sha256Hex } from './hash.js';

const DIRECTORY = 'files';
const DEFAULT_NAME = 'file';
const DEFAULT_MIME = 'application/octet-stream';
const STORED_CHANNEL = 'xxii:files';
const IMAGE = /^image\/(png|jpeg|gif|webp|avif|bmp|svg\+xml)$/;

const stored = new BroadcastChannel(STORED_CHANNEL);
let fileWork = 0;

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

const ifMissing = (error) => {
  if (error.name === 'NotFoundError') return null;
  throw error;
};

const openFile = async (checksum) => {
  const root = await navigator.storage.getDirectory();
  const directory = await root.getDirectoryHandle(DIRECTORY);
  const handle = await directory.getFileHandle(checksum);
  return handle.getFile();
};

const readFile = async ({ checksum, size }) => {
  const file = await openFile(checksum).catch(ifMissing);
  return file?.size === size ? file : null;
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

const writeFile = async (checksum, blob) => {
  await fsi.write(DIRECTORY, checksum, blob);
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

const storeFile = async (file) => {
  const checksum = await checksumOf(file);
  await writeFile(checksum, file);
  const name = file.name || DEFAULT_NAME;
  const mime = file.type || DEFAULT_MIME;
  const dimensions = await imageSize(file);
  return { name, mime, size: file.size, checksum, ...dimensions };
};

const localFiles = async (files) => {
  const found = await Promise.all(files.map(readFile));
  return files.filter((file, index) => found[index]);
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

const clearFiles = async () => {
  const names = await fsi.list(DIRECTORY);
  await Promise.all(names.map((name) => fsi.remove(DIRECTORY, name)));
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
export { localFiles, clearFiles, writeBlob, sendBlob, readBlob, SerialTask };
export { hasFileWork, withFileWork };
