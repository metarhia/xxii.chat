const START_TIMEOUT = 8000;
const ATTACH_WRITER = 'xxii:opfs-writer';
const NEED_WRITER = 'xxii:opfs-writer-needed';
const bindings = new WeakSet();

const bindOpfsWriter = (serviceWorker, initial) => {
  if (typeof Worker !== 'function' || bindings.has(serviceWorker)) return;
  bindings.add(serviceWorker);
  let candidate = null;
  let active = null;
  let hidden = false;
  let unavailable = false;

  const stop = (entry) => {
    if (!entry) return;
    if (candidate === entry) candidate = null;
    if (active === entry) active = null;
    clearTimeout(entry.timer);
    entry.worker.terminate();
  };

  const connect = (target) => {
    if (unavailable || hidden || !target || target.state === 'redundant') {
      return;
    }
    if (candidate?.target === target) return;
    stop(candidate);
    let worker;
    let channel;
    try {
      worker = new Worker(new URL('./opfs-writer.js', import.meta.url), {
        type: 'module',
      });
      channel = new MessageChannel();
      const entry = { worker, target, timer: null };
      candidate = entry;
      entry.timer = setTimeout(() => stop(entry), START_TIMEOUT);
      worker.addEventListener('error', () => stop(entry), { once: true });
      worker.addEventListener('message', ({ data }) => {
        if (data === 'unavailable' && candidate === entry) {
          unavailable = true;
          stop(entry);
        }
        if (data === 'closed') stop(entry);
        if (data !== 'ready' || candidate !== entry) return;
        clearTimeout(entry.timer);
        candidate = null;
        stop(active);
        active = entry;
      });
      worker.postMessage(ATTACH_WRITER, [channel.port1]);
      target.postMessage({ type: ATTACH_WRITER }, [channel.port2]);
    } catch {
      channel?.port1.close();
      channel?.port2.close();
      if (candidate?.worker === worker) stop(candidate);
      else worker?.terminate();
    }
  };

  const current = () => serviceWorker.controller ?? initial;
  serviceWorker.addEventListener('message', ({ source, data }) => {
    if (data?.type === NEED_WRITER && source === current()) connect(source);
  });
  serviceWorker.addEventListener('controllerchange', () => connect(current()));
  globalThis.addEventListener('pagehide', () => {
    hidden = true;
    stop(candidate);
    stop(active);
  });
  globalThis.addEventListener('pageshow', () => {
    if (!hidden) return;
    hidden = false;
    connect(current());
  });
  connect(current());
};

export { bindOpfsWriter };
