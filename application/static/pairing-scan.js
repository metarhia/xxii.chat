import { scanQrImage } from './qr-image.js';

const INTERVAL_MS = 300;
const MAX_SIDE = 1280;
const MAX_PHOTO_BYTES = 20 * 1024 * 1024;

const canScan = () =>
  typeof globalThis.navigator?.mediaDevices?.getUserMedia === 'function';

const detectorOf = async () => {
  const Detector = globalThis.BarcodeDetector;
  if (!Detector) return null;
  try {
    const formats = await Detector.getSupportedFormats?.();
    if (formats && !formats.includes('qr_code')) return null;
    return new Detector({ formats: ['qr_code'] });
  } catch {
    return null;
  }
};

const scanner = async () => {
  const detector = await detectorOf();
  let canvas = null;
  return async (source, width, height) => {
    if (!width || !height) return null;
    if (detector) {
      const found = await detector.detect(source).catch(() => []);
      if (found[0]?.rawValue) return found[0].rawValue;
    }
    canvas ??= document.createElement('canvas');
    const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(source, 0, 0, w, h);
    return scanQrImage(context.getImageData(0, 0, w, h));
  };
};

const scanPhoto = async (file) => {
  if (file.size > MAX_PHOTO_BYTES) throw new Error('photo/too-large');
  const image = await createImageBitmap(file);
  try {
    const read = await scanner();
    return await read(image, image.width, image.height);
  } finally {
    image.close();
  }
};

const startScan = async (video, onText, signal) => {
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
  const read = await scanner();
  if (stopped) return;
  let busy = false;
  timer = setInterval(async () => {
    if (busy || timer === null) return;
    busy = true;
    try {
      const text = await read(video, video.videoWidth, video.videoHeight);
      if (timer === null) return;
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

export { canScan, scanPhoto, startScan };
