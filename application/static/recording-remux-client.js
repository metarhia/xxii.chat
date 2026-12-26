import { textError, workerError } from './coded-error.js';

const WORKER = new URL('./recording-remux-worker.js', import.meta.url);

const openRemux = async (file, options, signal) => {
  const { extension, timeline, duration, smart = false } = options;
  signal.throwIfAborted();
  const worker = new Worker(WORKER, { type: 'module' });
  let reply = Promise.withResolvers();
  const abort = () => {
    reply.reject(signal.reason);
    worker.terminate();
  };
  const close = () => {
    worker.terminate();
    signal.removeEventListener('abort', abort);
  };
  signal.addEventListener('abort', abort, { once: true });
  worker.onerror = worker.onmessageerror = () =>
    reply.reject(textError('recording.error.remuxResult'));
  worker.onmessage = ({ data }) => {
    if (data.error) {
      reply.reject(workerError(data, 'recording.error.remuxResult'));
    } else {
      reply.resolve(data);
    }
  };
  try {
    const source =
      file.recording && !file.blob
        ? { recording: file.recording }
        : { blob: file.blob ?? file };
    worker.postMessage({ ...source, extension, timeline, duration, smart });
    const plan = await reply.promise;
    const copy = async (write, progress) => {
      let sent = 0;
      for (;;) {
        signal.throwIfAborted();
        reply = Promise.withResolvers();
        worker.postMessage({ next: true });
        const { chunk, done } = await reply.promise;
        if (done) return;
        sent += chunk.byteLength;
        const time = Math.round((plan.timeline.duration * sent) / plan.size);
        await write(chunk, time);
        progress(time);
      }
    };
    return { ...plan, copy, close };
  } catch (error) {
    close();
    throw error;
  }
};
export { openRemux };
