import { fail, isCount } from './canonical.js';
import { chatOf, isShown } from './chat-entry.js';
import { createDirectPages, prepareHistory } from './direct-pages.js';
import { isRandomId } from './ids.js';
import { namedOf } from './chat-states.js';
import { headView, trustedOf } from './chat-heads.js';

const PAGE = 50;
const MAX_PAGE = 100;
const MAX_TARGETS = 64;
const MAX_RELATED = 1024;
const MAX_SEARCH = 100;
const SEARCH_SCAN = 512;
const FILES_SCAN = 512;
const TEXT_LENGTH = 256;

const codeOf = (error) => (typeof error?.code === 'string' ? error.code : '');

const isWhole = (entry) => 'content' in entry;

const isWindow = (args) => {
  const { before, after, around, limit = PAGE } = args;
  const isLimit = Number.isSafeInteger(limit) && limit > 0 && limit <= MAX_PAGE;
  const given = [before, after, around].filter((value) => value !== undefined);
  const direct = args.chat?.startsWith('direct:');
  const isPosition = (value) =>
    value === undefined || isCount(value) || (direct && isRandomId(value));
  const isAround = around === undefined || isRandomId(around);
  return (
    isLimit &&
    given.length <= 1 &&
    isPosition(before) &&
    isPosition(after) &&
    isAround
  );
};

const matches = (body, needle) => {
  const content = typeof body?.content === 'string' ? body.content : '';
  const title = typeof body?.title === 'string' ? body.title : '';
  return `${title}\n${content}`.toLowerCase().includes(needle);
};

const hasFiles = (item) => (item.body?.files?.length ?? 0) > 0;

const groupsOf = (positions) => {
  const sorted = [...positions].sort((a, b) => a - b);
  const groups = [];
  for (const seq of sorted) {
    const group = groups.at(-1);
    if (group !== undefined && seq - group.first < MAX_PAGE) group.last = seq;
    else groups.push({ first: seq, last: seq });
  }
  return groups;
};

const namedSeqs = (state) => namedOf(state).filter((seq) => seq > 0);

const chunksOf = (list, size) => {
  const chunks = [];
  for (let i = 0; i < list.length; i += size) {
    chunks.push(list.slice(i, i + size));
  }
  return chunks;
};

const isNewestOf = (args) =>
  [args.before, args.after, args.around].every((value) => value === undefined);

const cursorOf = (before, chat) => `${before} ${chat}`;

const readCursor = (cursor) => {
  if (cursor === undefined || cursor === null) return null;
  if (typeof cursor !== 'string') return fail('chat/invalid');
  const at = cursor.indexOf(' ');
  const before = Number(cursor.slice(0, at));
  if (at < 1 || !isCount(before)) fail('chat/invalid');
  return { before, chat: cursor.slice(at + 1) };
};

// The entries of chats: fetched from the node in pages and kept in the
// copy, verified and learned, read back as windows, pins, search results
// and lists of files
const createChatPages = (options) => {
  const { files, report, once, session, call, isOnline, quietly } = options;
  const { copyOf, readWindow, storedAt, epochOf, writing } = options;
  const { readHead, changeHead, eachHead, tell, follow, nodeHead } = options;
  const { learnComments, learnGroup, checkEntry, verifyItems } = options;
  const { pendingOf, countInto, countNew } = options;
  const { readState, learnChanges, refusedOf, keepAllowed } = options;
  const { pinnedStates } = options;

  const storeWire = (chat, entries, head) =>
    copyOf(chat).store({ entries, head: trustedOf(head) });

  const storeOnly = async (chat, entries, head) => {
    const result = await storeWire(chat, entries, head);
    return { result, entries: entries.filter(isWhole) };
  };

  // The entries the node's states name come along, so that the device
  // derives those states itself
  const storeReply = async (chat, reply) => {
    const extra = reply.extra ?? [];
    if (extra.length === 0) return storeOnly(chat, reply.entries, reply.head);
    try {
      const entries = reply.entries.concat(extra);
      return await storeOnly(chat, entries, reply.head);
    } catch (error) {
      if (codeOf(error) !== 'EUNTRUSTED') throw error;
    }
    return storeOnly(chat, reply.entries, reply.head);
  };

  const rewritten = async (current, chat) => {
    await changeHead(current, chat, (head) =>
      head.problem === 'rewritten' ? head : { ...head, problem: 'rewritten' },
    );
    if (chat.startsWith('direct:')) {
      await current.history.add(chat, 0, 'rewritten');
    }
    tell(current, chat);
  };

  // Only the same signed text confirms an item: another one under its id
  // leaves a failed copy. An erased entry confirms only what the node
  // said it stored, as its text is gone
  const confirmOutbox = async (current, chat, entries) => {
    const operations = new Map(entries.map((e) => [e.operation, e]));
    const confirmed = [];
    const seqs = [];
    const taken = [];
    for (const item of current.outbox.list(chat)) {
      if (item.text === '') continue;
      let found = operations.get(item.opId) ?? null;
      if (!found && item.state === 'stored') {
        found = await copyOf(chat).find(item.opId);
      }
      if (!found) continue;
      const isSame = found.erased
        ? item.state === 'stored'
        : found.content?.op === item.text;
      if (isSame) {
        confirmed.push(item.opId);
        seqs.push(found.seq);
      } else if (!found.erased) {
        taken.push(item.opId);
      }
    }
    await current.outbox.confirm(chat, confirmed, seqs);
    await current.outbox.conflict(chat, taken);
    current.delivery?.kick(chat);
  };

  const addedSeqs = (entries, result, stored) => {
    const isNew = result.head.seq > stored;
    if (!isNew && result.added === 0 && result.erased === 0) return [];
    return entries.filter(isWhole).map((entry) => entry.seq);
  };

  const keepFound = async (current, chat, reply, commits) => {
    try {
      await storeWire(chat, reply.entries, reply.head);
      await changeHead(current, chat, (head) =>
        head.seq === 0
          ? nodeHead({ head: reply.head, read: null })(head)
          : head,
      );
    } catch (error) {
      const code = codeOf(error);
      if (code === 'EREWRITTEN') await rewritten(current, chat);
      else if (code !== 'ECONFLICT' && code !== 'EUNTRUSTED') throw error;
      if (chat.startsWith('direct:')) throw error;
      return;
    }
    const entries = reply.entries.filter(isWhole);
    if (commits && chat.startsWith('direct:')) {
      const waiting = current.unopened.get(chat);
      if (waiting?.size) {
        const opened = await readPositions(chat, new Set(waiting));
        entries.push(...opened);
      }
    }
    const targets = chat.startsWith('direct:')
      ? (await learnEntries(current, chat, entries, 0)).targets
      : await learnChanges(current, chat, entries);
    if (targets.length > 0) tell(current, chat, [], targets);
  };

  const fetchFound = async (current, chat, method, args) => {
    const epoch = epochOf(current, chat);
    const check = options.guard(current);
    const reply = await call(current, method, args);
    if (chat.startsWith('direct:') && !args.commits) {
      await prepareHistory(current, chat, reply.entries, null, options);
    }
    const task = async () => {
      await check();
      await keepFound(current, chat, reply, args.commits);
      return { ...reply, entries: reply.entries.filter(isWhole) };
    };
    const found = await writing(current, chat, epoch, task);
    return found ?? { ...reply, entries: [] };
  };

  const fetchStates = async (current, chat, targets) => {
    for (const part of chunksOf(targets, MAX_TARGETS)) {
      const epoch = epochOf(current, chat);
      const reply = await call(current, 'state', { chat, targets: part });
      const extra = { entries: reply.extra, head: reply.head };
      if (!reply.extra.length) continue;
      const task = () => keepFound(current, chat, extra);
      await writing(current, chat, epoch, task);
    }
  };

  const refreshStates = (current, chat, items) => {
    const targets = items
      .filter((item) => isShown(item.type))
      .map((item) => item.opId);
    if (targets.length === 0 || !isOnline()) return;
    const key = `state ${chat} ${targets[0]} ${targets.length}`;
    quietly(once(current, key, () => fetchStates(current, chat, targets)));
  };

  async function learnEntries(current, chat, entries, stored) {
    if (!chat.startsWith('direct:')) await learnGroup(current, chat, entries);
    const head = await readHead(current, chat);
    const counted = await countNew(current, chat, entries, head);
    await changeHead(current, chat, countInto(counted, stored));
    if (current.storageOnly) return { targets: [] };
    await confirmOutbox(current, chat, entries);
    if (counted.files.length > 0) files.want(chat, counted.files).catch(report);
    const targets = await learnChanges(current, chat, entries);
    return { targets, repeat: counted.repeat };
  }

  async function readPositions(chat, positions) {
    const entries = [];
    for (const group of groupsOf(positions)) {
      const limit = group.last - group.first + 1;
      const range = { after: group.first - 1, limit };
      const found = await readWindow(chat, range);
      for (const entry of found.entries) {
        if (positions.has(entry.seq)) entries.push(entry);
      }
    }
    return entries;
  }

  const findTargets = async (current, chat, targets) => {
    const entries = [];
    const absent = [];
    for (const target of targets) {
      const found = await copyOf(chat).find(target);
      if (found === null) absent.push(target);
      else entries.push(found);
    }
    if (absent.length === 0 || !isOnline()) return entries;
    const ops = absent.slice(0, MAX_TARGETS);
    const asked = fetchFound(current, chat, 'find', { chat, ops });
    const reply = await quietly(asked);
    if (reply === false) return entries;
    return entries.concat(reply.entries);
  };

  const relatedOf = async (current, chat, items) => {
    const seqs = new Set(items.map((item) => item.seq));
    const opIds = new Set(items.map((item) => item.opId));
    const positions = new Set();
    for (const item of items) {
      if (!isShown(item.type)) continue;
      const state = await readState(chat, item.opId);
      if (state === null) continue;
      const named = namedSeqs(state);
      if (state.order?.pin) {
        for (const pin of Object.values(state.order.pin)) named.push(pin.seq);
      }
      if (item.seq === 0) {
        for (const change of state.held ?? []) named.push(change.seq);
      }
      for (const seq of named) {
        if (positions.size === MAX_RELATED) break;
        if (seq > 0 && !seqs.has(seq)) positions.add(seq);
      }
    }
    const targets = new Set();
    for (const item of items) {
      if (item.seq > 0 && item.target !== '' && !opIds.has(item.target)) {
        targets.add(item.target);
      }
    }
    const read = await readPositions(chat, positions);
    const found = await findTargets(current, chat, [...targets]);
    const known = new Set(read.map((entry) => entry.seq));
    const extra = found.filter((entry) => !known.has(entry.seq));
    return verifyItems(current, chat, read.concat(extra));
  };

  const pendingChanges = async (current, chat, pending) => {
    if (!chat.startsWith('direct:')) return [];
    const bases = pending.filter((item) => isShown(item.type));
    if (bases.length === 0) return [];
    const changes = await relatedOf(current, chat, bases);
    if (changes.length === 0) return [];
    const refused = await refusedOf(chat, bases.concat(changes));
    return changes.filter((item) => !refused.has(item.opId));
  };

  const locate = async (current, chat, opId) => {
    const found = await copyOf(chat).find(opId);
    if (found !== null) return found.seq;
    if (!isOnline()) return 0;
    const args = { chat, ops: [opId] };
    const reply = await fetchFound(current, chat, 'find', args);
    const { entries } = reply;
    const entry = entries.find((item) => item.operation === opId);
    return entry === undefined ? 0 : entry.seq;
  };

  const direct = createDirectPages({
    readHead,
    readPositions,
    pendingOf,
    verifyItems,
    relatedOf,
    keepAllowed,
    locate,
  });

  const rangeOf = async (current, chat, args) => {
    const { before, after, around, limit = PAGE } = args;
    if (around === undefined) return { before, after, limit };
    const seq = await locate(current, chat, around);
    if (seq === 0) fail('chat/unknown');
    const half = Math.floor(limit / 2);
    return { after: Math.max(0, seq - half - 1), limit };
  };

  const fetchPins = async (current, chat, after) => {
    await fetchFound(current, chat, 'pins', { chat, after });
  };

  const pinnedItems = async (current, chat, states) => {
    const positions = new Set();
    const unknown = [];
    for (const state of states) {
      if (state.seq > 0) positions.add(state.seq);
      else unknown.push(state.target);
    }
    const read = await readPositions(chat, positions);
    const found = await findTargets(current, chat, unknown);
    const items = await verifyItems(current, chat, read.concat(found));
    const byTarget = new Map(items.map((item) => [item.opId, item]));
    return states
      .map((state) => byTarget.get(state.target))
      .filter((item) => item !== undefined);
  };

  const pins = async (args) => {
    const current = session();
    const { chat, after = 0 } = args ?? {};
    chatOf(chat);
    if (!isCount(after)) fail('chat/invalid');
    if (isOnline()) await quietly(fetchPins(current, chat, after));
    const { states, next } = await pinnedStates(chat, after, MAX_TARGETS);
    const items = await pinnedItems(current, chat, states);
    return { items, next };
  };

  const searchChat = async (current, chat, needle, before, budget) => {
    const isDirect = chat.startsWith('direct:');
    const limit = isDirect ? Math.min(budget, PAGE) : budget;
    const scan = await copyOf(chat).scan({ before, limit });
    const items = await verifyItems(current, chat, scan.entries);
    const allowed = isDirect
      ? await direct.searchable(current, chat, items)
      : await keepAllowed(chat, items);
    const found = allowed.filter((item) => matches(item.body, needle));
    const lowest = scan.entries.at(-1)?.seq ?? 0;
    const isDone = scan.entries.length < limit || lowest <= 1;
    return { found, next: isDone ? 0 : lowest, scanned: scan.entries.length };
  };

  const chatsFrom = async (current, from) => {
    const chats = [];
    for await (const head of eachHead(current)) chats.push(head.chat);
    chats.sort();
    return chats.filter((chat) => chat >= from);
  };

  const searchFrom = async (current, chats, needle, start, limit) => {
    let items = [];
    let budget = SEARCH_SCAN;
    for (let i = 0; i < chats.length; i++) {
      const name = chats[i];
      const isStart = name === start?.chat && start.before > 0;
      let before = isStart ? start.before : undefined;
      let next = -1;
      while (next !== 0 && budget > 0 && items.length < limit) {
        const step = await searchChat(current, name, needle, before, budget);
        const room = limit - items.length;
        const taken = step.found.slice(0, room);
        budget -= step.scanned;
        items = items.concat(taken);
        next = taken.length < step.found.length ? taken.at(-1).seq : step.next;
        before = next;
      }
      if (budget > 0 && items.length < limit) continue;
      if (next !== 0) return { items, cursor: cursorOf(next, name) };
      const following = chats[i + 1];
      const cursor = following === undefined ? null : cursorOf(0, following);
      return { items, cursor };
    }
    return { items, cursor: null };
  };

  const search = async (args) => {
    const current = session();
    const { chat, text, cursor, limit = 20 } = args ?? {};
    const isText = typeof text === 'string' && text.trim() !== '';
    if (!isText || text.length > TEXT_LENGTH) fail('chat/invalid');
    const isLimit = Number.isSafeInteger(limit) && limit > 0;
    if (!isLimit || limit > MAX_SEARCH) fail('chat/invalid');
    if (chat !== undefined) chatOf(chat);
    const needle = text.trim().toLowerCase();
    const start = readCursor(cursor);
    const from = start?.chat ?? '';
    const chats = chat === undefined ? await chatsFrom(current, from) : [chat];
    return searchFrom(current, chats, needle, start, limit);
  };

  const filesOnline = async (current, chat, before, limit) => {
    const args = { chat, before, limit };
    const reply = await fetchFound(current, chat, 'files', args);
    const { entries } = reply;
    const items = await verifyItems(current, chat, entries);
    const found = items.filter(hasFiles).sort((a, b) => b.seq - a.seq);
    return { items: found, next: reply.next };
  };

  const filesOffline = async (current, chat, before, limit) => {
    const scan = await copyOf(chat).scan({ before, limit: FILES_SCAN });
    const items = await verifyItems(current, chat, scan.entries);
    const found = items.filter(hasFiles);
    const taken = found.slice(0, limit);
    const isCut = taken.length < found.length;
    const isEnd = scan.entries.length < FILES_SCAN;
    const lowest = scan.entries.at(-1)?.seq ?? 0;
    if (isCut) return { items: taken, next: taken.at(-1).seq };
    return { items: taken, next: isEnd || lowest <= 1 ? 0 : lowest };
  };

  const listFiles = async (args) => {
    const current = session();
    const { chat, before, limit = PAGE } = args ?? {};
    chatOf(chat);
    if (!isWindow({ before, limit })) fail('chat/invalid');
    if (isOnline()) {
      const found = await quietly(filesOnline(current, chat, before, limit));
      if (found !== false) return found;
    }
    return filesOffline(current, chat, before, limit);
  };

  const keepPage = async (current, chat, reply) => {
    const { result, entries } = await storeReply(chat, reply);
    const moved = { head: reply.head, read: null };
    const head = await changeHead(current, chat, nodeHead(moved));
    await learnComments(current, reply.comments ?? []);
    const stored = reply.entries.findLast(isWhole)?.seq ?? 0;
    const { targets, repeat } = await learnEntries(
      current,
      chat,
      entries,
      stored,
    );
    if (chat.startsWith('direct:') && current.connected) {
      await current.history.add(chat, head.seq, head.problem);
    }
    if (current.watched.get(chat) === null) {
      current.watched.set(chat, Date.now());
    }
    const seqs = addedSeqs(reply.entries, result, head.stored);
    const isChanged = seqs.length > 0 || targets.length > 0;
    if (isChanged) tell(current, chat, seqs, targets);
    return repeat;
  };

  const fetchPage = async (current, chat, args, history = false) => {
    const epoch = epochOf(current, chat);
    const head = await readHead(current, chat);
    if (head.problem !== '') return false;
    const check = options.guard(current);
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const known = (await copyOf(chat).head()).seq;
        const reply = await call(current, 'read', { chat, ...args, known });
        let result = true;
        if (history) {
          const { entries } = reply;
          result = await prepareHistory(current, chat, entries, args, options);
          if (result === args.before) return false;
        }
        const task = async () => {
          await check();
          const repeat = await keepPage(current, chat, reply);
          return history && repeat ? 'repeat' : result;
        };
        const done = await writing(current, chat, epoch, task);
        return done ?? false;
      } catch (error) {
        const code = codeOf(error);
        if (code === 'EREWRITTEN') {
          await writing(current, chat, epoch, () => rewritten(current, chat));
          return false;
        }
        const isLate = code === 'ECONFLICT';
        if (history && isLate && attempt > 0) throw error;
        if (isLate && (isNewestOf(args) || attempt > 0)) return false;
        if (!isLate && (code !== 'EUNTRUSTED' || attempt > 0)) throw error;
      }
    }
    return false;
  };

  const loadPage = (current, chat, args) => {
    const { before = '', after = '', limit = PAGE } = args;
    const epoch = epochOf(current, chat);
    const key = `read ${chat} ${epoch} ${before} ${after} ${limit}`;
    return once(current, key, () => fetchPage(current, chat, args));
  };

  const entryAt = async (current, chat, seq) => {
    const stored = await storedAt(chat, seq);
    if (stored !== null || !isOnline()) return stored;
    await quietly(loadPage(current, chat, { after: seq - 1, limit: 1 }));
    return storedAt(chat, seq);
  };

  const verifiedAt = async (current, chat, seq) => {
    const entry = await entryAt(current, chat, seq);
    if (entry === null || entry.erased) return null;
    return checkEntry(current, chat, entry).catch(() => null);
  };

  const refreshNewest = (current, chat, limit) => {
    if (!isOnline()) return Promise.resolve(false);
    return quietly(loadPage(current, chat, { limit }));
  };

  const fillHole = (current, chat, range) => {
    const limit = range.last - range.first + 1;
    const args = { before: range.last + 1, limit };
    if (!isOnline()) return Promise.resolve(false);
    return quietly(loadPage(current, chat, args));
  };

  const fillHoles = async (current, chat, missing) => {
    if (missing.length === 0) return false;
    for (const range of missing) {
      const isLoaded = await fillHole(current, chat, range);
      if (!isLoaded) return false;
    }
    return true;
  };

  // What the copy holds is shown at once; the rest comes with `chat/changed`
  const windowOf = async (current, chat, range) => {
    const window = await readWindow(chat, range);
    if (window.head.seq === 0 && !isNewestOf(range) && isOnline()) {
      const filled = await quietly(loadPage(current, chat, range));
      if (filled) return readWindow(chat, range);
    }
    if (window.missing.length === 0) return window;
    const filling = quietly(fillHoles(current, chat, window.missing));
    if (window.entries.length > 0) return window;
    const isFilled = await filling;
    return isFilled ? readWindow(chat, range) : window;
  };

  const openNewest = async (current, chat, limit) => {
    current.watched.set(chat, null);
    const stored = await copyOf(chat).head();
    const loading = refreshNewest(current, chat, limit);
    if (stored.seq > 0) return;
    if (chat.startsWith('direct:') && current.outbox.list(chat).length) return;
    await loading;
  };

  const page = async (args) => {
    const current = session();
    const { chat } = args ?? {};
    chatOf(chat);
    if (!isWindow(args)) fail('chat/invalid');
    const isNewest = isNewestOf(args);
    if (isNewest) await openNewest(current, chat, args.limit ?? PAGE);
    const cursor = args.before ?? args.after;
    const numeric = typeof cursor === 'number';
    if (chat.startsWith('direct:') && !numeric) {
      const query = { ...args, limit: args.limit ?? PAGE };
      return direct.page(current, chat, query);
    }
    const range = await rangeOf(current, chat, args);
    const window = await windowOf(current, chat, range);
    const items = await verifyItems(current, chat, window.entries);
    if (!isNewest) refreshStates(current, chat, items);
    const related = await relatedOf(current, chat, items);
    const head = await readHead(current, chat);
    if (head.seq > head.stored) quietly(follow(current, chat));
    const first = window.entries[0]?.seq ?? 0;
    const last = Math.max(
      window.entries.at(-1)?.seq ?? range.after ?? 0,
      window.missing.at(-1)?.last ?? 0,
    );
    let isTop = last >= window.head.seq;
    if (!isTop) {
      const newest = await copyOf(chat).scan({ limit: 1 });
      isTop = last >= (newest.entries[0]?.seq ?? 0);
    }
    const confirmed = new Set(items.concat(related).map((item) => item.opId));
    const pending = isTop ? await pendingOf(current, chat, confirmed) : [];
    for (const change of await pendingChanges(current, chat, pending)) {
      if (!confirmed.has(change.opId)) related.push(change);
    }
    const all = items.concat(pending, related);
    const refused = await refusedOf(chat, all);
    const isKept = (item) => !refused.has(item.opId);
    return {
      chat,
      items: items.concat(pending).filter(isKept),
      related: related.filter(isKept),
      head: headView(head),
      missing: window.missing,
      more: { before: first > 1, after: !isTop },
    };
  };

  const loadStored = async (current, chat, seqs) => {
    for (const group of groupsOf(seqs)) {
      const limit = group.last - group.first + 1;
      const args = { after: group.first - 1, limit };
      await quietly(loadPage(current, chat, args));
    }
  };

  const confirmWaiting = async (current) => {
    const byChat = new Map();
    for (const item of current.outbox.waiting()) {
      const seqs = byChat.get(item.chat) ?? [];
      seqs.push(item.seq);
      byChat.set(item.chat, seqs);
    }
    for (const [chat, seqs] of byChat) await loadStored(current, chat, seqs);
  };

  return {
    fetchFound,
    historyPage: (current, chat, args) => fetchPage(current, chat, args, true),
    loadPage,
    loadStored,
    confirmWaiting,
    refreshNewest,
    entryAt,
    verifiedAt,
    pendingChanges,
    page,
    pins,
    search,
    listFiles,
  };
};

export { createChatPages, chunksOf, MAX_TARGETS, PAGE };
