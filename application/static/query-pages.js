const BUSY_RETRIES = 5;
const BUSY_MS = 50;

const pause = (ms, signal) => {
  signal?.throwIfAborted();
  const { promise, resolve, reject } = Promise.withResolvers();
  let timer = 0;
  const stop = () => {
    clearTimeout(timer);
    reject(signal.reason);
  };
  timer = setTimeout(() => {
    signal?.removeEventListener('abort', stop);
    resolve();
  }, ms);
  signal?.addEventListener('abort', stop, { once: true });
  return promise;
};

const queryPage = async (storage, query, { permit, signal }) => {
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    try {
      return await storage.query(query, { permit });
    } catch (error) {
      if (error?.code !== 'EBUSY' || attempt >= BUSY_RETRIES) throw error;
    }
    await pause(BUSY_MS * 2 ** attempt, signal);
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

export { BUSY_RETRIES, pause, queryPage, forEachPage };
