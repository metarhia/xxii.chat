import { attachStorageIo, connectStorageOwner } from './globalstorage.js';
import { STORAGE_NAME } from './storage-usage.js';

const WORKER = new URL('./storage-io-worker.js', import.meta.url);
const TRANSITIONS = new Set(['ESTALE', 'ECLOSED']);

let executor = null;
let connecting = null;
const unanswered = new WeakSet();

const isTransition = (error) =>
  TRANSITIONS.has(error?.code) || unanswered.has(error);

const startStorageIo = () => {
  if (executor) return true;
  if (typeof Worker !== 'function') return false;
  const options = { type: 'module', name: 'xxii-storage-io' };
  const worker = new Worker(WORKER, options);
  try {
    executor = attachStorageIo(STORAGE_NAME, worker);
  } catch (error) {
    worker.terminate();
    throw error;
  }
  return true;
};

const ownerOf = () => {
  if (connecting) return connecting;
  const options = { target: 'service-worker' };
  const pending = connectStorageOwner(STORAGE_NAME, options);
  connecting = pending;
  pending.catch((error) => {
    if (connecting === pending) connecting = null;
    if (error?.name === 'TimeoutError') unanswered.add(error);
  });
  return pending;
};

const ownerRequest = async (command, input, options) => {
  const pending = ownerOf();
  const owner = await pending;
  try {
    return await owner.request(command, input, options);
  } catch (error) {
    if (isTransition(error) && connecting === pending) {
      connecting = null;
      await owner.close();
    }
    throw error;
  }
};

export { isTransition, ownerRequest, startStorageIo };
