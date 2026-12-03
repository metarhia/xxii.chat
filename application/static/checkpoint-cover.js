import { createSet, readCheckpoint, splitEntries } from './checkpoint.js';

const coverOf = async (options) => {
  const { scope, entries, applied } = options;
  const items = applied
    .map((item) => readCheckpoint(item))
    .filter((item) => item !== null && item.scope === scope);
  const parts = splitEntries(entries);
  if (parts.length === 0) return { covered: false, epoch: null, count: 0 };
  const epochs = [...new Set(items.map((item) => item.epoch))];
  epochs.sort((a, b) => b - a);
  for (const epoch of epochs) {
    const wanted = new Set(
      items
        .filter((item) => item.epoch === epoch)
        .map((item) => `${item.count}:${item.root}`),
    );
    const have = [];
    for (const part of parts) {
      const set = await createSet({ scope, epoch, entries: part });
      have.push(`${set.count}:${set.root}`);
    }
    if (have.every((line) => wanted.has(line))) {
      return { covered: true, epoch, count: entries.length };
    }
  }
  return { covered: false, epoch: null, count: 0 };
};

export { coverOf };
