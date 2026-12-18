import { fail } from './canonical.js';
import { isShown } from './chat-entry.js';
import { openEntry, readEntry, readStored } from './chat-entry.js';
import { verifyListEntry } from './chat-entry.js';
import { MAX_TARGETS } from './chat-pages.js';
import { boundedTime } from './chat-states.js';

const BEFORE_JOINING = 'chat/before-joining';
const HINT_PAGES = 8;
const REREAD = ['entry/unknown-sender', 'entry/denied'];

const codeOf = (error) => (typeof error?.code === 'string' ? error.code : '');

// Order, dates and the sidebar show the signed time bounded by the period
const shownBody = (body, period) => {
  const signed = body?.timestamp;
  if (typeof signed !== 'number') return body;
  const timestamp = boundedTime(signed, period);
  return timestamp === signed ? body : { ...body, timestamp };
};

const itemOf = (chat, entry, header, body, status) => ({
  chat,
  seq: entry.seq,
  period: entry.period,
  opId: header.opId,
  seen: header.seen,
  type: header.type,
  target: header.target,
  userId: header.userId,
  deviceId: header.deviceId,
  body: shownBody(body, entry.period),
  status,
  code: '',
  waits: '',
});

const STATUS = { pending: 'pending', stored: 'pending', failed: 'failed' };

const ownItemOf = (item) => ({
  chat: item.chat,
  seq: 0,
  period: 0,
  opId: item.opId,
  type: item.type,
  target: item.target,
  userId: item.userId,
  deviceId: item.deviceId,
  body: shownBody(item.body, 0),
  status: STATUS[item.state],
  code: item.code,
  waits: item.waits,
});

const addSorted = (list, seq) =>
  list.includes(seq) ? list : list.concat(seq).sort((a, b) => a - b);

const mentionsMe = (body, userId) =>
  (body?.mentions ?? []).some((pair) => pair[1] === userId);

// The verification of entries: signatures of devices present in their
// period, keys asked from the node, entries opened
const createChatVerify = (options) => {
  const { report, once, isOnline, quietly } = options;
  const { copyOf, isDelivered } = options;
  const { joinedAt, fetchFound, tell, call, accountOf } = options;

  const checked = new WeakMap();

  const verifyList = async (current, parsed, period) => {
    const { userId, scope } = parsed.header;
    if (scope.startsWith('direct:')) {
      const members = scope.slice(7).split('_');
      if (!members.includes(userId) || !members.includes(current.userId)) {
        fail('entry/denied');
      }
    }
    const kept = await accountOf(current, userId, false, scope);
    try {
      return await verifyListEntry(parsed, kept, period);
    } catch (error) {
      if (!REREAD.includes(codeOf(error))) throw error;
    }
    const fresh = await accountOf(current, userId, true, scope);
    return verifyListEntry(parsed, fresh, period);
  };

  const isFresh = (entry, head) => {
    if (entry.erased) return false;
    if (entry.seq > Math.min(head.read.seq, head.stored)) return true;
    return readStored(entry).entry.header.type === 'keys';
  };

  const isReplyToMe = async (current, chat, body) => {
    const parent = body?.replyTo;
    if (parent === undefined) return false;
    const found = await copyOf(chat).find(parent);
    if (found === null) return null;
    if (found.erased) return false;
    const { header } = readStored(found).entry;
    return header.userId === current.userId;
  };

  const countEntry = async (current, chat, parsed, counted) => {
    const { header, seq } = parsed;
    counted.last = Math.max(counted.last, seq);
    if (header.userId === current.userId) return;
    if (mentionsMe(parsed.body, current.userId)) counted.mentions.push(seq);
    const isReply = await isReplyToMe(current, chat, parsed.body);
    if (isReply) counted.replies.push(seq);
  };

  const countInto = (counted, stored) => (known) => ({
    ...known,
    stored: Math.max(known.stored, stored),
    last: Math.max(known.last, counted.last),
    mentions: counted.mentions.reduce(addSorted, known.mentions),
    replies: counted.replies.reduce(addSorted, known.replies),
  });

  const learnKeys = (current, chat, parsed, seq) =>
    current.chain.learnKeys(chat, parsed, seq);

  const openBody = async (current, chat, parsed, missing, seq = 0) => {
    if (current.storageOnly) return null;
    if (parsed.body !== null) return parsed.body;
    const { chain } = current;
    const commit = parsed.header.key;
    const found =
      seq > 0
        ? await chain.named(chat, commit, seq)
        : { isKnown: true, material: await chain.material(chat, commit) };
    if (!found.isKnown) missing.add(commit);
    if (found.material === null) return null;
    return openEntry(parsed, found.material);
  };

  const verifyText = async (current, chat, text) => {
    try {
      const parsed = readEntry(text);
      if (parsed.header.scope !== chat) return null;
      await verifyList(current, parsed, Infinity);
      const body = await openBody(current, chat, parsed, new Set());
      const entry = { seq: 0, period: 0 };
      return itemOf(chat, entry, parsed.header, body, 'unconfirmed');
    } catch (error) {
      if (!codeOf(error).startsWith('entry/')) report(error);
      return null;
    }
  };

  // A received `keys` entry gives the key of the waiting entry it came
  // with; the node's copy of it gives the same key again later
  const learnWaiting = async (current, chat, text) => {
    try {
      const parsed = readEntry(text);
      const { chain } = current;
      const known = await chain.material(chat, parsed.body.commit);
      if (known !== null) return;
      await verifyList(current, parsed, Infinity);
      await chain.given(chat, parsed);
    } catch (error) {
      if (!codeOf(error).startsWith('entry/')) report(error);
    }
  };

  const learnWaitingKeys = async (current, chat) => {
    for (const item of current.outbox.list(chat)) {
      const isGiven = item.received && item.type === 'keys';
      if (isGiven) await learnWaiting(current, chat, item.text);
    }
  };

  const receivedBody = async (current, chat, opId) => {
    const matches = (item) => item.received && item.opId === opId;
    const item = current.outbox.list(chat).find(matches);
    if (!item || item.type === 'keys') return null;
    await learnWaitingKeys(current, chat);
    const found = await verifyText(current, chat, item.text);
    return found?.opId === opId ? found.body : null;
  };

  const deliveryOf = async (current, item, offered = false) => {
    if (item.userId !== current.userId || item.status === 'failed') return;
    if (await isDelivered(current, item)) item.delivered = true;
    const { delivery } = current;
    if (!delivery) return;
    const waiting = await delivery.waiting(item.chat, item.opId);
    if (waiting === null) return;
    if (waiting) {
      if (item.status === 'confirmed') item.waits = 'chat/copy';
    } else if (await delivery.failure(item.chat, item.opId)) {
      item.code = 'chat/copy';
    } else if (offered) {
      item.waits = 'chat/home';
    }
  };

  const pendingOf = async (current, chat, confirmed = new Set()) => {
    if (current.storageOnly) return [];
    const items = [];
    await learnWaitingKeys(current, chat);
    for (const item of current.outbox.list(chat)) {
      if (confirmed.has(item.opId) || item.type === 'keys') continue;
      if (item.body !== null || item.replay) {
        const own = ownItemOf(item);
        if (chat.startsWith('direct:')) {
          own.seen = item.text
            ? readEntry(item.text).header.seen
            : Number.MAX_SAFE_INTEGER;
        }
        if (item.replay && own.body === null) {
          const parsed = readEntry(item.text);
          const body = await openBody(current, chat, parsed, new Set());
          own.body = shownBody(body, 0);
        }
        await deliveryOf(current, own, item.offered);
        items.push(own);
        continue;
      }
      const found = await verifyText(current, chat, item.text);
      if (found !== null) items.push(found);
    }
    return items;
  };

  const keysIn = async (current, chat, entries) => {
    if (current.storageOnly) return 0;
    let gained = 0;
    for (const entry of entries) {
      if (entry.erased) continue;
      const parsed = readStored(entry).entry;
      if (parsed.header.type !== 'keys') continue;
      const verified = checkEntry(current, chat, entry);
      const sender = await verified.catch(() => null);
      if (sender === null) continue;
      if (await learnKeys(current, chat, parsed, entry.seq)) gained++;
    }
    return gained;
  };

  const fetchKeys = async (current, chat, commits = []) => {
    if (commits.length === 0) return 0;
    const args = { chat, commits: commits.slice(0, MAX_TARGETS) };
    const reply = await fetchFound(current, chat, 'find', args);
    if (chat.startsWith('direct:')) return reply.entries.length;
    return keysIn(current, chat, reply.entries);
  };

  const keyHints = async (current, chat) => {
    if (!isOnline()) return null;
    const members = [];
    let after = '';
    let key = null;
    for (let page = 0; page < HINT_PAGES; page++) {
      const reply = await call(current, 'keys', { chat, after });
      key = reply.key;
      members.push(...reply.members);
      if (!reply.next) break;
      after = reply.next;
    }
    return { key, members };
  };

  const learnNewest = async (current, chat, hinted) => {
    if (!isOnline()) return;
    const key = hinted ?? (await keyHints(current, chat))?.key ?? null;
    if (key === null) return;
    const args = { chat, after: key.seq - 1, limit: 1 };
    const reply = await fetchFound(current, chat, 'read', args);
    if (chat.startsWith('direct:')) return;
    const found = reply.entries.filter((entry) => entry.seq === key.seq);
    await keysIn(current, chat, found);
  };

  const verifyOffered = (current, parsed) =>
    verifyList(current, parsed, Infinity);

  async function checkEntry(current, chat, entry) {
    const known = checked.get(entry);
    if (known?.current === current && known.chat === chat) return known.parsed;
    const parsed = readStored(entry).entry;
    if (parsed.header.scope !== chat) fail('entry/chat');
    await verifyList(current, parsed, entry.period);
    checked.set(entry, { current, chat, parsed });
    return parsed;
  }

  const verifyOne = async (current, chat, entry, missing, since) => {
    if (entry.erased) return null;
    try {
      const parsed = await checkEntry(current, chat, entry);
      const { header } = parsed;
      if (header.type === 'keys') {
        await learnKeys(current, chat, parsed, entry.seq);
        return null;
      }
      const isBefore = entry.seq < since;
      const asked = isBefore ? new Set() : missing;
      const body = await openBody(current, chat, parsed, asked, entry.seq);
      const item = itemOf(chat, entry, header, body, 'confirmed');
      await deliveryOf(current, item);
      if (isBefore && body === null) item.code = BEFORE_JOINING;
      return item;
    } catch (error) {
      if (!codeOf(error).startsWith('entry/')) report(error);
      return null;
    }
  };

  const noteEntry = async (current, chat, entry, counted) => {
    const { type } = readStored(entry).entry.header;
    if (type !== 'keys' && !isShown(type)) return;
    const parsed = await checkEntry(current, chat, entry);
    const { header } = parsed;
    if (header.type === 'keys') {
      await learnKeys(current, chat, parsed, entry.seq);
      return;
    }
    const body = await openBody(current, chat, parsed, new Set(), entry.seq);
    const named = body?.files ?? [];
    const operation = header.opId;
    const filed = named.map((file) => ({ ...file, operation }));
    counted.files = counted.files.concat(filed);
    if (chat.startsWith('direct:')) {
      const { seq, period } = entry;
      const item = { opId: operation, body, seq, period };
      const other = header.userId !== current.userId;
      const mentions = other && mentionsMe(body, current.userId);
      const replies = other ? await isReplyToMe(current, chat, body) : false;
      await current.order.put(chat, item, mentions, replies);
      if (!other) {
        if (await current.order.resolveReplies(chat, operation)) {
          counted.repeat = true;
        }
      }
      counted.last = Math.max(counted.last, seq);
      return;
    }
    if (entry.seq <= counted.read) return;
    const opened = { header, seq: entry.seq, body };
    await countEntry(current, chat, opened, counted);
  };

  const countNew = async (current, chat, entries, head) => {
    const read = head.read.seq;
    const counted = { mentions: [], replies: [], last: 0, files: [], read };
    if (current.storageOnly) return counted;
    const direct = chat.startsWith('direct:');
    if (direct) await keysIn(current, chat, entries);
    for (const entry of entries) {
      try {
        if (direct) {
          if (entry.erased) {
            await current.order.drop(chat, entry.operation);
            continue;
          }
          if (readStored(entry).entry.header.type === 'keys') continue;
        } else if (!isFresh(entry, head)) {
          continue;
        }
        await noteEntry(current, chat, entry, counted);
      } catch (error) {
        if (direct && !codeOf(error).startsWith('entry/')) throw error;
        if (!codeOf(error).startsWith('entry/')) report(error);
      }
    }
    return counted;
  };

  const reopen = (current, chat) => {
    const waiting = current.unopened.get(chat);
    current.unopened.delete(chat);
    tell(current, chat, waiting === undefined ? [] : [...waiting]);
  };

  const askKeys = (current, chat, commits, seqs) => {
    const waiting = current.unopened.get(chat) ?? new Set();
    for (const seq of seqs) {
      if (waiting.size >= 500) waiting.delete(waiting.values().next().value);
      waiting.add(seq);
    }
    current.unopened.set(chat, waiting);
    if (!isOnline()) return;
    const { askedKeys } = current;
    const fresh = commits.filter((commit) => !askedKeys.has(commit));
    if (fresh.length === 0) return;
    const wanted = fresh.toSorted().slice(0, MAX_TARGETS);
    const key = `keys ${chat} ${wanted.join(',')}`;
    const task = async () => {
      const found = await fetchKeys(current, chat, wanted);
      for (const commit of wanted) askedKeys.add(commit);
      if (found > 0 || chat.startsWith('direct:')) reopen(current, chat);
    };
    quietly(once(current, key, task));
  };

  const verifyItems = async (current, chat, entries) => {
    if (current.storageOnly) return [];
    const missing = new Set();
    const items = [];
    const unopened = [];
    const since = entries.length === 0 ? 0 : await joinedAt(current, chat);
    for (const entry of entries) {
      const item = await verifyOne(current, chat, entry, missing, since);
      if (item === null) continue;
      items.push(item);
      if (item.body === null && item.code === '') unopened.push(item.seq);
    }
    if (missing.size > 0) askKeys(current, chat, [...missing], unopened);
    return items;
  };

  return {
    checkEntry,
    verifyOffered,
    openBody,
    verifyItems,
    receivedBody,
    pendingOf,
    countInto,
    countNew,
    fetchKeys,
    reopen,
    keyHints,
    learnNewest,
  };
};

export { createChatVerify };
