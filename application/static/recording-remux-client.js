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
  worker.onerror = (event) => reply.reject(new Error(event.message));
  worker.onmessageerror = () =>
    reply.reject(new Error('Could not read the remux result.'));
  worker.onmessage = ({ data }) => {
    if (data.error) reply.reject(new Error(data.error));
    else reply.resolve(data);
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
