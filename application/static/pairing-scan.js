const INTERVAL_MS = 250;

const canScan = () =>
  typeof globalThis.BarcodeDetector === 'function' &&
  typeof globalThis.navigator?.mediaDevices?.getUserMedia === 'function';

const startScan = async (video, onText, signal) => {
  const detector = new globalThis.BarcodeDetector({ formats: ['qr_code'] });
  const options = { video: { facingMode: 'environment' }, audio: false };
  const stream = await navigator.mediaDevices.getUserMedia(options);
  let timer = null;
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    timer = null;
    signal.removeEventListener('abort', stop);
    for (const track of stream.getTracks()) track.stop();
    if (video.srcObject === stream) video.srcObject = null;
  };
  try {
    signal.throwIfAborted();
    signal.addEventListener('abort', stop, { once: true });
    video.srcObject = stream;
    await video.play();
    signal.throwIfAborted();
  } catch (error) {
    stop();
    throw error;
  }
  let busy = false;
  timer = setInterval(async () => {
    if (busy || timer === null) return;
    busy = true;
    try {
      const found = await detector.detect(video);
      if (timer === null) return;
      const text = found[0]?.rawValue;
      if (typeof text === 'string' && text !== '') {
        stop();
        onText(text);
      }
    } catch {
      return;
    } finally {
      busy = false;
    }
  }, INTERVAL_MS);
};

export { canScan, startScan };
