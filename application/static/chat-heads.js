import { fail, isCount } from './canonical.js';
import { chatOf, isChat } from './chat-entry.js';

const MAX_CHATS = 100;

const emptyHead = (chat) => ({
  chat,
  seq: 0,
  hash: '',
  period: 0,
  shown: 0,
  stored: 0,
  read: { seq: 0, shown: 0 },
  marked: 0,
  peer: null,
  last: 0,
  mentions: [],
  replies: [],
  problem: '',
  role: null,
  since: 0,
  roster: 0,
  about: null,
  by: '',
  removed: false,
});

const trustedOf = (head) => ({
  seq: head.seq,
  hash: head.hash,
  period: head.period,
});

const headView = (head) => ({
  seq: head.seq,
  shown: head.shown,
  read: head.read.seq,
});

const kindOf = (chat) => (isChat(chat) ? chatOf(chat).kind : '');

// What a device shows of its chats: summaries, read marks, mentions and
// replies, and the heads the node tells
const createChatHeads = (options) => {
  const { broadcast, report, session, call, quietly } = options;
  const { readHead, changeHead, eachHead, readWindow } = options;
  const { isClosedGroup, groupSummary, noteRoster, repairLater } = options;
  const { pendingOf, pendingChanges, verifyItems } = options;
  const { stateOf = async () => 'open' } = options;

  const shownOf = async (current, chat, seq) => {
    const entry = await options.entryAt(current, chat, seq);
    return entry?.content?.shown ?? null;
  };

  const moveRead = (seq, shown) => (head) => {
    if (seq <= head.read.seq) return head;
    const read = { seq, shown: shown ?? head.read.shown };
    const isAfter = (position) => position > seq;
    const mentions = head.mentions.filter(isAfter);
    const replies = head.replies.filter(isAfter);
    return { ...head, read, mentions, replies };
  };

  const sendMark = async (current, chat, seq) => {
    const position = await call(current, 'mark', { chat, seq });
    return changeHead(current, chat, (head) => {
      const next = moveRead(position.seq, position.shown)(head);
      const isSame = next.read.seq === position.seq;
      const read = isSame ? { ...position } : next.read;
      const marked = head.marked > position.seq ? head.marked : 0;
      return { ...next, read, marked };
    });
  };

  const lastOf = async (current, head) => {
    if (head.last === 0) return null;
    const range = { after: head.last - 1, limit: 1 };
    const found = await readWindow(head.chat, range);
    const items = await verifyItems(current, head.chat, found.entries);
    return items[0] ?? null;
  };

  const unreadOf = (head) => {
    if (kindOf(head.chat) === 'comments') return 0;
    return Math.max(0, head.shown - head.read.shown);
  };

  const groupOf = (item) => ({
    role: item.role,
    since: item.since ?? 0,
    roster: item.roster ?? 0,
    about: item.about ?? null,
    removed: item.role === null,
  });

  const nodeHead = (item) => (known) => {
    const same = item.head.seq === known.seq && known.seq > 0;
    if (
      same &&
      item.head.hash !== known.hash &&
      kindOf(known.chat) === 'direct'
    ) {
      return { ...known, problem: 'rewritten' };
    }
    const isNewer = item.head.seq > known.seq;
    const moved = isNewer ? { ...trustedOf(item.head) } : {};
    if (isNewer) moved.shown = item.head.shown;
    const next = { ...known, ...moved };
    if (item.peer !== undefined) next.peer = item.peer;
    if (item.role !== undefined) {
      Object.assign(next, groupOf(item));
      if (known.since !== next.since) {
        next.by = '';
        next.waiting = false;
      }
    }
    if (item.read === null) return next;
    return moveRead(item.read.seq, item.read.shown)(next);
  };

  // The `about` a new one names: the own one still waiting, else the newest
  const priorOf = (current, head) => {
    const waiting = current.outbox.priorAbout(head.chat);
    if (waiting !== '') return waiting;
    return head.about?.op ?? '';
  };

  const summaryOf = async (current, head, withLast, isRequest = false) => {
    const isShown = withLast && !isRequest;
    const last = isShown ? await lastOf(current, head) : null;
    const group = await groupSummary(current, head, isRequest);
    if (isRequest) group.waiting = true;
    let mentions = head.mentions.length;
    let replies = head.replies.length;
    if (kindOf(head.chat) === 'direct' && !current.storageOnly) {
      const counts = await current.order.unread(head.chat, head.read.seq);
      mentions = counts.mentions;
      replies = counts.replies;
    }
    return {
      chat: head.chat,
      head: { seq: head.seq, shown: head.shown },
      read: head.read,
      unread: unreadOf(head),
      mentions,
      replies,
      last,
      peer: head.peer,
      problem: head.problem,
      prior: priorOf(current, head),
      ...group,
    };
  };

  const announce = async (current, chat, seqs, targets) => {
    const head = await readHead(current, chat);
    const state = await stateOf(current, head);
    if (state === 'over') return null;
    const pending = await pendingOf(current, chat);
    const view = headView(head);
    const changes = { chat, head: view, seqs, targets, pending };
    const related = await pendingChanges(current, chat, pending);
    if (related.length > 0) changes.related = related;
    if (current.closed) return null;
    broadcast('chat/changed', changes);
    return summaryOf(current, head, true, state === 'request');
  };

  const tell = (current, chat, seqs = [], targets = []) => {
    if (current.closed) return;
    const { inflight } = current;
    const key = `summary ${chat}`;
    const task = announce(current, chat, seqs, targets);
    inflight.set(key, task);
    const send = (item) => {
      if (!item || inflight.get(key) !== task) return;
      broadcast('chat/summary', { items: [item] });
    };
    const done = () => {
      if (inflight.get(key) === task) inflight.delete(key);
    };
    task.then(send).finally(done).catch(report);
  };

  const mark = async (args) => {
    const current = session();
    const { chat, seq } = args ?? {};
    chatOf(chat);
    if (!isCount(seq) || seq < 1) fail('chat/invalid');
    const entry = await options.entryAt(current, chat, seq);
    const shown = entry?.content?.shown ?? null;
    if (shown !== null) {
      await current.delivery?.mark(chat, seq, entry.operation);
    }
    await changeHead(current, chat, (head) => {
      const next = moveRead(seq, shown)(head);
      return next === head ? head : { ...next, marked: seq };
    });
    const head = await quietly(sendMark(current, chat, seq));
    tell(current, chat);
    const known = head === false ? await readHead(current, chat) : head;
    return known.read;
  };

  const summary = async (args) => {
    const current = session();
    const { chats } = args ?? {};
    const items = [];
    const add = async (head, withLast) => {
      const state = await stateOf(current, head);
      const isRequest = state === 'request';
      if (state !== 'over') {
        items.push(await summaryOf(current, head, withLast, isRequest));
      }
    };
    if (chats === undefined) {
      for await (const head of eachHead(current)) {
        if (kindOf(head.chat) !== 'comments') await add(head, false);
      }
      return { items };
    }
    if (!Array.isArray(chats) || chats.length > MAX_CHATS) fail('chat/invalid');
    for (const chat of chats) {
      chatOf(chat);
      await add(await readHead(current, chat), true);
    }
    return { items };
  };

  const isSameHead = (a, b) =>
    a.seq === b.seq &&
    a.problem === b.problem &&
    a.read.seq === b.read.seq &&
    a.read.shown === b.read.shown &&
    a.peer === b.peer &&
    a.role === b.role &&
    a.since === b.since &&
    a.roster === b.roster &&
    a.about?.seq === b.about?.seq &&
    a.removed === b.removed;

  const learnHead = async (current, item) => {
    const { chat } = item;
    const before = await readHead(current, chat);
    const head = await changeHead(current, chat, nodeHead(item));
    const state = await stateOf(current, head, true);
    const isChanged = !isSameHead(head, before);
    if (state !== 'open') return { head, isMoved: false, isChanged, state };
    if (head.marked > 0 && !current.storageOnly) {
      await quietly(sendMark(current, chat, head.marked));
    }
    if (head.roster > 0) await noteRoster(current, chat, head.roster);
    const isOld = head.about !== null && head.about.seq < head.roster;
    if (isOld && isClosedGroup(chat)) repairLater(current, chat);
    const isMoved = head.seq > before.seq;
    return { head, isMoved, isChanged, state };
  };

  const onMark = (current) => (data) => {
    if (current.closed || typeof data?.chat !== 'string') return;
    const { chat, userId, seq } = data;
    const task = async () => {
      if (userId !== current.userId) {
        const peer = (head) =>
          seq > (head.peer ?? 0) ? { ...head, peer: seq } : head;
        await changeHead(current, chat, peer);
      } else {
        const shown = await shownOf(current, chat, seq);
        await changeHead(current, chat, moveRead(seq, shown));
      }
      tell(current, chat);
    };
    quietly(task());
  };

  // A comment head that changed is told: the tab counts its entries
  const learnComments = async (current, heads) => {
    for (const head of heads) {
      if (kindOf(head?.chat) !== 'comments') continue;
      const item = { chat: head.chat, head, read: null };
      const before = await readHead(current, head.chat);
      const after = await changeHead(current, head.chat, nodeHead(item));
      if (!isSameHead(after, before)) tell(current, head.chat);
    }
  };

  return {
    tell,
    summary,
    mark,
    onMark,
    nodeHead,
    learnHead,
    learnComments,
  };
};

export { createChatHeads, emptyHead, headView, trustedOf };
