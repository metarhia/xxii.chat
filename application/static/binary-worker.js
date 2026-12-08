import { BinaryStore, openFiles } from './globalstorage.js';
import { bodyKeyOf, writeBytes } from './binary-io.js';
import { STORAGE_NAME } from './storage-usage.js';

let opening = null;

const storeOf = () => {
  opening ??= openFiles(STORAGE_NAME).then((files) => new BinaryStore(files));
  return opening;
};

const plainOf = (namespace) => {
  if (typeof namespace !== 'string' || bodyKeyOf(namespace)) {
    throw new Error('Encrypted bodies are written by the service worker');
  }
  return namespace;
};

const actions = {
  async write({ draft, offset, bytes }) {
    const binary = await storeOf();
    const namespace = plainOf(draft?.namespace);
    const { id } = draft;
    const file = await binary.open({ namespace, id, existing: true });
    try {
      return { length: await writeBytes(file, bytes, offset) };
    } finally {
      await file.close();
    }
  },

  async blob({ reference, type }) {
    const binary = await storeOf();
    plainOf(reference?.namespace);
    const reader = await binary.openSealed(reference);
    try {
      return { blob: await reader.blob({ type }) };
    } finally {
      await reader.close();
    }
  },
};

self.onmessage = async ({ data }) => {
  const { id, action, input } = data;
  try {
    const run = actions[action];
    if (!run) throw new Error('Unknown binary worker request');
    const result = await run(input);
    self.postMessage({ id, ...result });
  } catch (error) {
    self.postMessage({ id, error: error.message });
  }
};

self.postMessage({ ready: true });
