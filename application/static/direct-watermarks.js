const MAX_HOLES = 256;
const MAX_DEVICES = 256;

const isCounter = (value) => Number.isSafeInteger(value) && value > 0;

const holesFor = (entry, ctr) => {
  const gap = ctr - entry.high - 1;
  if (gap <= 0) return;
  if (entry.holes.length + gap > MAX_HOLES) {
    entry.holes = [];
    return;
  }
  for (let hole = entry.high + 1; hole < ctr; hole++) entry.holes.push(hole);
};

const readEntry = (item) => {
  const holes = Array.isArray(item?.holes) ? item.holes : [];
  const isShape =
    isCounter(item?.high) &&
    holes.length <= MAX_HOLES &&
    holes.every((hole) => isCounter(hole) && hole < item.high);
  return isShape ? { high: item.high, holes: holes.slice() } : null;
};

const createWatermarks = (saved) => {
  const seen = new Map();
  for (const [deviceId, item] of Object.entries(saved ?? {})) {
    const entry = readEntry(item);
    if (entry !== null && seen.size < MAX_DEVICES) seen.set(deviceId, entry);
  }

  const note = (deviceId, ctr) => {
    if (!isCounter(ctr)) return false;
    const entry = seen.get(deviceId);
    if (entry === undefined) {
      if (seen.size >= MAX_DEVICES) return false;
      seen.set(deviceId, { high: ctr, holes: [] });
      return true;
    }
    if (ctr > entry.high) {
      holesFor(entry, ctr);
      entry.high = ctr;
      return true;
    }
    const at = entry.holes.indexOf(ctr);
    if (at === -1) return false;
    entry.holes.splice(at, 1);
    return true;
  };

  const mark = (deviceId) => {
    const entry = seen.get(deviceId);
    if (entry === undefined) return 0;
    return entry.holes.length === 0 ? entry.high : entry.holes[0] - 1;
  };

  const exported = () => {
    const found = {};
    for (const [deviceId, entry] of seen) {
      found[deviceId] = { high: entry.high, holes: entry.holes.slice() };
    }
    return found;
  };

  const holes = (deviceId) => (seen.get(deviceId)?.holes.length ?? 0) > 0;

  return {
    note,
    mark,
    holes,
    devices: () => [...seen.keys()],
    export: exported,
  };
};

const covers = (nodes, names, ctr) => {
  for (const name of names) {
    const value = nodes?.[name];
    if (isCounter(value) && value >= ctr) return true;
  }
  return false;
};

export { MAX_HOLES, MAX_DEVICES, isCounter, createWatermarks, covers };
