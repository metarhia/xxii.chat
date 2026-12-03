import { fail } from './canonical.js';

const CHUNK = 64;
const MAX_PAGE = 128;
const MAX_PAGE_BYTES = 98304;

const isCount = (value) => Number.isSafeInteger(value) && value >= 0;

const createJournal = async (state, options = {}) => {
  const { chunk = CHUNK } = options;
  const nameOf = (index) => `journal-${Math.floor(index / chunk)}`;
  const stored = await state.read('journal');
  const meta = stored ?? { count: 0, horizon: 0 };
  if (!isCount(meta.count) || !isCount(meta.horizon)) {
    fail('protected/corrupt');
  }
  const isRange = meta.horizon <= meta.count;
  if (!isRange) fail('protected/corrupt');
  let { count, horizon } = meta;
  let cached = { name: '', items: [] };
  let tail = Promise.resolve();

  const serial = (task) => {
    const next = tail.then(task, task);
    tail = next.catch(() => {});
    return next;
  };

  const load = async (name) => {
    if (cached.name === name) return cached.items;
    const file = await state.read(name);
    const items = file === null ? [] : file.items;
    const isList = Array.isArray(items) && items.length <= chunk;
    if (!isList) fail('protected/corrupt');
    cached = { name, items };
    return items;
  };

  const save = async (name, items) => {
    await state.write(name, { items });
    cached = { name, items };
  };

  const saveMeta = (count, horizon) =>
    state.write('journal', { count, horizon });

  const append = (texts) =>
    serial(async () => {
      if (texts.length === 0) return count;
      let position = count;
      let name = nameOf(position);
      const offset = position % chunk;
      const used = (await load(name)).slice(0, offset);
      let items = used.concat(new Array(offset - used.length).fill(''));
      for (const text of texts) {
        if (typeof text !== 'string') fail('protected/corrupt');
        const next = nameOf(position);
        if (next !== name) {
          await save(name, items);
          name = next;
          items = [];
        }
        items.push(text);
        position++;
      }
      await save(name, items);
      await saveMeta(position, horizon);
      count = position;
      return count;
    });

  const read = (after, limit = MAX_PAGE, bytes = MAX_PAGE_BYTES) =>
    serial(async () => {
      const from = Math.max(after, horizon);
      const max = Math.min(limit, MAX_PAGE);
      const items = [];
      let size = 0;
      for (let at = from; at < count && items.length < max; at++) {
        const list = await load(nameOf(at));
        const text = list[at % chunk];
        if (text === undefined) fail('protected/corrupt');
        const isFull = items.length > 0 && size + text.length > bytes;
        if (isFull) break;
        items.push(text);
        size += text.length;
      }
      return { from, items, count, horizon };
    });

  const compact = (upTo) =>
    serial(async () => {
      const target = Math.min(upTo, count);
      const next = Math.floor(target / chunk) * chunk;
      if (next <= horizon) return horizon;
      const first = Math.floor(horizon / chunk);
      await saveMeta(count, next);
      horizon = next;
      cached = { name: '', items: [] };
      for (let at = first; at * chunk < next; at++) {
        await state.drop(`journal-${at}`);
      }
      return horizon;
    });

  const reset = (to) =>
    serial(async () => {
      await saveMeta(to, to);
      horizon = to;
      count = to;
      cached = { name: '', items: [] };
    });

  const redact = (isDropped) =>
    serial(async () => {
      let changed = 0;
      for (let at = Math.floor(horizon / chunk); at * chunk < count; at++) {
        const name = `journal-${at}`;
        const items = (await load(name)).slice();
        let isChanged = false;
        for (let i = 0; i < items.length; i++) {
          if (items[i] === '' || !isDropped(items[i])) continue;
          items[i] = '';
          isChanged = true;
          changed++;
        }
        if (isChanged) await save(name, items);
      }
      return changed;
    });

  return {
    append,
    read,
    redact,
    compact,
    reset,
    count: () => count,
    horizon: () => horizon,
  };
};

export { CHUNK, MAX_PAGE, MAX_PAGE_BYTES, createJournal };
