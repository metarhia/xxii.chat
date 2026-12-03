import { sizeText } from './recording-files.js';

const PARTS = [
  ['recordings', 'Recordings'],
  ['app', 'Other browser storage'],
];
const PERCENT = 100;
const MIN_SHARE = 0.5;

const bytesOf = (value) => (Number.isFinite(value) && value > 0 ? value : 0);

const estimate = async (storage = globalThis.navigator?.storage) => {
  if (typeof storage?.estimate !== 'function') return null;
  try {
    const { usage, quota } = await storage.estimate();
    return { usage: bytesOf(usage), quota: bytesOf(quota) };
  } catch {
    return null;
  }
};

const breakdownOf = ({ usage, quota, sizes } = {}) => {
  const recordings = bytesOf(sizes?.recordings);
  const app = Math.max(0, bytesOf(usage) - recordings);
  const total = recordings + app;
  return { recordings, app, total, quota: bytesOf(quota) };
};

const sharesOf = ({ recordings, app, total, quota }) => {
  const scale = Math.max(quota, total);
  const shareOf = (bytes) => {
    if (scale === 0 || bytes === 0) return 0;
    return Math.max(MIN_SHARE, (bytes / scale) * PERCENT);
  };
  return {
    recordings: shareOf(recordings),
    app: shareOf(app),
  };
};

const usageText = ({ total, quota }) => {
  const used = `Browser storage · ${sizeText(total)} used`;
  if (!Number.isFinite(quota) || quota <= 0) return used;
  return `${used} · ${sizeText(quota - total)} available of ${sizeText(quota)}`;
};

const partTexts = (breakdown) =>
  PARTS.map(([name, label]) => ({
    name,
    text: `${label} ${sizeText(breakdown[name])}`,
  }));

const partsText = (breakdown) =>
  partTexts(breakdown)
    .map(({ text }) => text)
    .join(' · ');

export { PARTS, estimate, breakdownOf, sharesOf };
export { usageText, partTexts, partsText };
