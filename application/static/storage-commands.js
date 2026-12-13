import { bodyKeyOf } from './binary-io.js';

const MAX_WRITE = 64 * 1024 * 1024;

const plainOf = (reference) => {
  const namespace = reference?.namespace;
  if (typeof namespace !== 'string' || bodyKeyOf(namespace) !== null) {
    throw new TypeError('Protected bodies stay in the service worker');
  }
  return namespace;
};

const bytesOf = async (data) => {
  if (!(data instanceof Blob)) {
    throw new TypeError('Recording data must be a Blob');
  }
  if (data.size < 1 || data.size > MAX_WRITE) {
    throw new RangeError('Invalid recording write size');
  }
  return new Uint8Array(await data.arrayBuffer());
};

const writeRecording = async (services, input, { signal }) => {
  const { recording, offset, data, overwrite } = input ?? {};
  if (typeof recording !== 'string') {
    throw new TypeError('Invalid recording ID');
  }
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw new RangeError('Invalid recording offset');
  }
  if (typeof overwrite !== 'boolean') {
    throw new TypeError('Invalid recording overwrite flag');
  }
  const bytes = await bytesOf(data);
  signal.throwIfAborted();
  const write = { recording, offset, bytes, overwrite };
  return services.recordings.place(write, { signal });
};

const readBlob = async ({ storage }, input) => {
  const { reference, type } = input ?? {};
  plainOf(reference);
  const reader = await storage.binary.openSealed(reference);
  try {
    return await reader.blob({ type });
  } finally {
    await reader.close();
  }
};

const COMMANDS = {
  'recording/write': writeRecording,
  'binary/blob': readBlob,
};

const runStorageCommand = async (services, command, input, context) => {
  const run = Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : null;
  if (!run) throw new TypeError('Unknown storage owner command');
  return run(services, input, context);
};

export { MAX_WRITE, runStorageCommand };
