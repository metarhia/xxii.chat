const PAGE = 64;
const MAX_PAGES = 300;
const FORGIVEN = new Set(['store/missing-predecessor']);

const codeOf = (error) => error?.code ?? error?.message ?? 'sync/error';

const serveHistory = async (store, args = {}) => {
  const { after = 0, limit = PAGE } = args;
  const isShape = Number.isSafeInteger(after) && after >= 0;
  if (!isShape || !Number.isSafeInteger(limit) || limit < 0) {
    const error = new Error('sync/invalid');
    error.code = 'sync/invalid';
    throw error;
  }
  const { head } = await store.status();
  const all = await store.historyTo(head);
  const count = Math.min(limit, PAGE);
  return { head, total: all.length, events: all.slice(after, after + count) };
};

const submitPages = async (store, remote, start, total) => {
  let after = start;
  let learned = 0;
  for (let page = 0; page < MAX_PAGES && after < total; page++) {
    const reply = await remote.history({ after });
    if (!Array.isArray(reply?.events) || reply.events.length === 0) break;
    const { results } = await store.submitChain(reply.events);
    learned += results.filter((item) => item.status !== 'duplicate').length;
    after += reply.events.length;
  }
  return learned;
};

const fetchMissing = async (store, remote, known) => {
  const { seq } = await store.status();
  const first = Math.max(0, seq - 1);
  try {
    return await submitPages(store, remote, first, known.total);
  } catch (error) {
    if (!FORGIVEN.has(error?.code) || first === 0) throw error;
    return submitPages(store, remote, 0, known.total);
  }
};

const announceMissing = async (store, remote, known) => {
  const { head } = await store.status();
  const events = await store.historyTo(head);
  let after = Math.min(known.total, events.length);
  let sent = 0;
  while (after < events.length && sent < MAX_PAGES) {
    const page = events.slice(after, after + PAGE);
    await remote.announce({ events: page });
    after += page.length;
    sent++;
  }
  return sent;
};

const exchange = async (options) => {
  const { store, remote, onLearned = async () => {}, push = true } = options;
  const known = await remote.history({ after: 0, limit: 0 });
  const relation = await store.assessHead(known.head);
  let learned = 0;
  if (relation === 'unknown' || relation === 'branch') {
    learned = await fetchMissing(store, remote, known);
  }
  const after = await store.status();
  const mine = await store.assessHead(known.head);
  const isAhead = mine === 'behind' || relation === 'branch';
  if (push && isAhead && remote.announce) {
    await announceMissing(store, remote, known);
  }
  if (learned > 0) await onLearned({ learned, conflict: after.conflict });
  return {
    learned,
    relation,
    conflict: after.conflict,
    head: after.head,
    known: mine,
  };
};

const createMembershipSync = (options) => {
  const { members, onLearned } = options;
  let tail = Promise.resolve();
  const serial = (task) => {
    const next = tail.then(task, task);
    tail = next.catch(() => {});
    return next;
  };
  return {
    serve: async (args) => serveHistory(await members(), args),
    exchange: (remote, push = true) =>
      serial(async () =>
        exchange({ store: await members(), remote, onLearned, push }),
      ),
    learn: (events) =>
      serial(async () => {
        const store = await members();
        const { results } = await store.submitChain(events);
        const learned = results.filter((i) => i.status !== 'duplicate').length;
        if (learned > 0) await onLearned?.({ learned });
        return { learned, results: results.map((i) => i.status) };
      }),
  };
};

export {
  PAGE,
  MAX_PAGES,
  codeOf,
  serveHistory,
  exchange,
  createMembershipSync,
};
