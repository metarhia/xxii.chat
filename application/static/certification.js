import { createCertifier, createIndex } from './checkpoint.js';

const createCertification = (options) => {
  const { members } = options;
  const index = createIndex();
  const certifier = createCertifier({ index });
  const known = new Set();
  let head = '';

  const refresh = async () => {
    const store = await members();
    const status = await store.status();
    if (status.head === head) return false;
    const items = await store.checkpoints();
    const ids = new Set(items.map((item) => item.eventId));
    index.retain((id) => ids.has(id));
    for (const item of items) {
      if (index.get(item.eventId) === null) index.add(item);
    }
    for (const id of [...known]) if (!ids.has(id)) known.delete(id);
    head = status.head;
    return true;
  };

  const addSets = async (sets) => {
    let added = 0;
    for (const [eventId, entries] of sets) {
      if (known.has(eventId) || index.get(eventId) === null) continue;
      const isAdded = await certifier
        .addSet(eventId, entries)
        .catch(() => false);
      if (!isAdded) continue;
      known.add(eventId);
      added++;
    }
    return added;
  };

  return {
    index,
    refresh,
    addSets,
    certified: (header, digest) => certifier.certified(header, digest),
    addProof: (entry) => certifier.addProof(entry),
  };
};

export { createCertification };
