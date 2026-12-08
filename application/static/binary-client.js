const WORKER = new URL('./binary-worker.js', import.meta.url);

let started = null;

const ownedOf = (bytes) =>
  bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice();

const start = () => {
  if (typeof Worker !== 'function') return Promise.resolve(null);
  const ready = Promise.withResolvers();
  const pending = new Map();
  let sequence = 0;
  let worker = null;
  const fail = (error) => {
    started = Promise.resolve(null);
    ready.resolve(null);
    for (const job of pending.values()) job.reject(error);
    pending.clear();
    worker?.terminate();
  };
  const call = (action, input, transfer = []) => {
    sequence += 1;
    const id = sequence;
    const reply = Promise.withResolvers();
    pending.set(id, reply);
    worker.postMessage({ id, action, input }, transfer);
    return reply.promise;
  };
  const client = {
    write: (draft, offset, data) => {
      const bytes = ownedOf(data);
      return call('write', { draft, offset, bytes }, [bytes.buffer]);
    },
    blob: async (reference, type) => {
      const reply = await call('blob', { reference, type });
      return reply.blob;
    },
  };
  try {
    worker = new Worker(WORKER, { type: 'module', name: 'xxii-binary' });
  } catch {
    return Promise.resolve(null);
  }
  worker.onerror = (event) => {
    event.preventDefault?.();
    fail(new Error(event.message || 'The storage worker failed'));
  };
  worker.onmessageerror = () => fail(new Error('Storage worker reply failed'));
  worker.onmessage = ({ data }) => {
    if (data.ready) {
      ready.resolve(client);
      return;
    }
    const job = pending.get(data.id);
    if (!job) return;
    pending.delete(data.id);
    if (data.error) job.reject(new Error(data.error));
    else job.resolve(data);
  };
  return ready.promise;
};

const binaryWorker = () => {
  started ??= start();
  return started;
};

export { binaryWorker };
