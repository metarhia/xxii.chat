import { delay } from './metautil.js';

const BUSY_RETRIES = 5;
const BUSY_MS = 50;

const queryPage = async (storage, query, { permit, signal }) => {
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    try {
      return await storage.query(query, { permit });
    } catch (error) {
      if (error?.code !== 'EBUSY' || attempt >= BUSY_RETRIES) throw error;
    }
    await delay(BUSY_MS * 2 ** attempt, signal);
  }
};

const forEachPage = async (storage, query, options, visit) => {
  let cursor;
  do {
    const page = await queryPage(storage, { ...query, cursor }, options);
    await visit(page.items);
    cursor = page.cursor;
  } while (cursor !== null);
};

export { BUSY_RETRIES, queryPage, forEachPage };
