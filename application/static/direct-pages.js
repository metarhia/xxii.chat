import { isShown } from './chat-entry.js';
import { headView } from './chat-heads.js';

const verifiedRange = async (entries, { before, limit }, check) => {
  const positions = new Map(entries.map((entry) => [entry.seq, entry]));
  let next = before;
  while (next > before - limit) {
    const entry = positions.get(next - 1);
    if (!entry || !('content' in entry)) break;
    if (!entry.erased) await check(entry);
    next--;
  }
  return next;
};

const prepareHistory = async (current, chat, entries, args, verify) => {
  const keys = new Set();
  const sealed = new Map();
  const check = async (entry) => {
    const parsed = await verify.checkEntry(current, chat, entry);
    if (current.storageOnly) return;
    const { type, key } = parsed.header;
    if (type === 'keys') keys.add(parsed.body.commit);
    else if (key) sealed.set(key, entry.seq);
  };
  let next = 0;
  if (args) {
    next = await verifiedRange(entries, args, check);
  } else {
    for (const entry of entries) {
      if ('content' in entry && !entry.erased) await check(entry);
    }
  }
  const missing = [];
  for (const [commit, seq] of sealed) {
    if (keys.has(commit)) continue;
    const found = await current.chain.named(chat, commit, seq);
    if (!found.isKnown) missing.push(commit);
  }
  if (!missing.length) return next;
  await verify.fetchKeys(current, chat, missing);
  if (args) {
    for (const commit of missing) {
      const found = await current.chain.named(chat, commit, sealed.get(commit));
      if (!found.isKnown) return args.before;
    }
  }
  return next;
};

const createDirectPages = (options) => {
  const { readHead, readPositions, verifyItems, pendingOf } = options;
  const { relatedOf, keepAllowed, locate } = options;

  const page = async (current, chat, args) => {
    const pending = await pendingOf(current, chat);
    const { around } = args;
    const { order } = current;
    if (around && !pending.some((item) => item.opId === around)) {
      const row = await order.get(chat, around);
      if (!row) await locate(current, chat, around);
    }
    const { rows, more } = await order.page(chat, args, pending);
    const positions = new Set(rows.map((row) => row.seq));
    positions.delete(0);
    const entries = await readPositions(chat, positions);
    const stored = await verifyItems(current, chat, entries);
    const byId = new Map();
    for (const item of pending.concat(stored)) byId.set(item.opId, item);
    const bases = rows.map((row) => byId.get(row.opId)).filter(Boolean);
    const changes = await relatedOf(current, chat, bases);
    const targets = new Set(bases.map((item) => item.opId));
    const waiting = pending.filter((item) => targets.has(item.target));
    const known = new Set(changes.map((item) => item.opId));
    for (const item of waiting) {
      if (!known.has(item.opId)) changes.push(item);
    }
    const items = await keepAllowed(chat, bases.concat(changes));
    const head = headView(await readHead(current, chat));
    return { chat, items, related: [], head, more, missing: [] };
  };

  const searchable = async (current, chat, items) => {
    const bases = items.filter((item) => isShown(item.type));
    const changes = await relatedOf(current, chat, bases);
    const deleted = new Set();
    const edits = new Map();
    for (const item of changes) {
      if (item.type === 'delete') deleted.add(item.target);
      if (item.type === 'edit') edits.set(item.target, item.body);
    }
    const found = [];
    for (const item of bases) {
      if (deleted.has(item.opId)) continue;
      const edit = edits.get(item.opId);
      const body = edit ? { ...item.body, ...edit } : item.body;
      found.push({ ...item, body });
    }
    return found;
  };

  return { page, searchable };
};

export { createDirectPages, prepareHistory, verifiedRange };
