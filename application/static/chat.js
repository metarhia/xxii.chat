import { isPair } from './pair.js';
import { settle } from './contributions.js';
import { MESSAGE_LENGTH, POST_LENGTH, QUOTE_LENGTH } from './chat-entry.js';
import { MAX_MENTIONS, MENTION_TAG, MENTION_PEER } from './chat-entry.js';

const REACTIONS = {
  like: '👍',
  love: '❤️',
  laugh: '😂',
  wow: '😮',
  sad: '😢',
  fire: '🔥',
  think: '🤔',
  hundred: '💯',
  dislike: '👎',
  mindblown: '🤯',
  shrug: '🤷',
  lightning: '⚡️',
  rocket: '🚀',
  clap: '👏',
  angry: '🤬',
  monocle: '🧐',
  brain: '🧠',
  robot: '🤖',
};

const MAX_LENGTH = MESSAGE_LENGTH;
const TEXT_LENGTH = POST_LENGTH;
const MAX_FILE_SIZE = 10 * 1024 * 1024;

const MAX_MENTION_TARGETS = MAX_MENTIONS;

const readMentionTargets = (value) => {
  if (typeof value !== 'string' || value.length > TEXT_LENGTH) return null;
  try {
    const entries = JSON.parse(value);
    if (!Array.isArray(entries) || entries.length > MAX_MENTION_TARGETS) {
      return null;
    }
    const targets = new Map();
    for (const entry of entries) {
      if (!Array.isArray(entry) || entry.length !== 2) return null;
      const [tag, peer] = entry;
      if (
        typeof tag !== 'string' ||
        !MENTION_TAG.test(tag) ||
        typeof peer !== 'string' ||
        !MENTION_PEER.test(peer) ||
        targets.has(tag)
      ) {
        return null;
      }
      targets.set(tag, peer);
    }
    return targets;
  } catch {
    return null;
  }
};

const isPost = (record) => typeof record.feed === 'string';

const containerOf = (record) => record.feed ?? record.chat;

const byTime = (a, b) => a.timestamp - b.timestamp;
const positionOf = (record) => (record.seq > 0 ? record.seq : Infinity);
const byPosition = (a, b) => {
  if (isPair(a.chat) && a.chat === b.chat) {
    return byTime(a, b) || (a.id < b.id ? -1 : Number(a.id > b.id));
  }
  return positionOf(a) - positionOf(b) || a.order - b.order || byTime(a, b);
};

const isDeleted = (record) => typeof record.deleted === 'number';

const dropDeleted = (messages, records, replies, keep) => {
  const dropped = new Set();
  for (const message of messages) {
    if (isDeleted(message) && !keep(message)) dropped.add(message.id);
  }
  if (dropped.size === 0) return messages;
  for (const message of messages) {
    if (isDeleted(message)) continue;
    let parent = message.replyTo;
    while (parent && dropped.delete(parent)) {
      parent = records.get(parent).replyTo;
    }
  }
  if (dropped.size === 0) return messages;
  for (const id of dropped) records.delete(id);
  for (const [parent, thread] of replies) {
    const shown = thread.filter((reply) => !dropped.has(reply.id));
    if (shown.length > 0) replies.set(parent, shown);
    else replies.delete(parent);
  }
  return messages.filter((message) => !dropped.has(message.id));
};

const appendCards = (replica, chat, items, records) => {
  for (const kind of ['call', 'recording', 'note']) {
    for (const id of replica.keys(kind)) {
      const record = replica.get(id);
      const { timestamp, call, stopped } = record;
      if (record.chat !== chat || typeof timestamp !== 'number') continue;
      const isDraft = call === '' && !Number.isFinite(stopped);
      if (kind === 'recording' && isDraft) continue;
      const card = { id, kind, ...record };
      items.push(card);
      records.set(id, card);
    }
  }
};

const NONE = () => false;

const threadsOf = (replica, chat, keep = NONE) => {
  if (!replica) return { items: [], records: new Map(), replies: new Map() };
  const posts = [];
  const messages = [];
  const records = new Map();
  const replies = new Map();
  for (const id of replica.keys('post')) {
    const record = replica.get(id);
    if (record.feed !== chat) continue;
    const post = { id, ...record };
    posts.push(post);
    records.set(id, post);
  }
  for (const id of replica.keys('message')) {
    const record = replica.get(id);
    if (record.chat !== chat) continue;
    const message = { id, ...record };
    messages.push(message);
    records.set(id, message);
    if (!record.replyTo) continue;
    const thread = replies.get(record.replyTo) ?? [];
    thread.push(message);
    replies.set(record.replyTo, thread);
  }
  for (const thread of replies.values()) thread.sort(byPosition);
  if (isPair(chat)) appendCards(replica, chat, messages, records);
  const items = dropDeleted(messages, records, replies, keep);
  if (posts.length > 0) {
    return { items: posts.sort(byPosition), records, replies };
  }
  if (!isPair(chat)) appendCards(replica, chat, items, records);
  return { items: items.sort(byPosition), records, replies };
};

const lineageOf = (records, id) => {
  const lineage = [];
  let fast = records.get(id);
  while (fast) {
    const slowId = lineage[Math.floor(lineage.length / 2)];
    if (fast.id === slowId) return [...new Set(lineage)];
    lineage.push(fast.id);
    fast = records.get(fast.replyTo);
  }
  return lineage;
};

const attachmentsOf = (replica, chat) => {
  const attachments = new Map();
  for (const id of replica.keys('file')) {
    const record = replica.get(id);
    if (record.chat !== chat) continue;
    const files = attachments.get(record.message) ?? [];
    files.push({ id, ...record });
    attachments.set(record.message, files);
  }
  for (const files of attachments.values()) {
    files.sort((a, b) => a.index - b.index);
  }
  return attachments;
};

const reactionsOf = (replica, chat) => {
  const items = [];
  for (const id of replica.keys('reaction')) {
    const record = replica.get(id);
    if (record.chat !== chat) continue;
    const { message, reaction, author: user, active } = record;
    const slot = JSON.stringify([message, reaction]);
    items.push({ slot, user, active: active === true });
  }
  const reactions = new Map();
  for (const [slot, authors] of settle(items)) {
    const [message, reaction] = JSON.parse(slot);
    const byMessage = reactions.get(message) ?? new Map();
    byMessage.set(reaction, authors);
    reactions.set(message, byMessage);
  }
  return reactions;
};

export { REACTIONS, MAX_LENGTH, TEXT_LENGTH, QUOTE_LENGTH, MAX_FILE_SIZE };
export { isPair, byPosition };
export { channelName as labelOf } from './names.js';
export { isPost, containerOf, isDeleted };
export { threadsOf, lineageOf };
export { attachmentsOf, reactionsOf };
export { MAX_MENTION_TARGETS, readMentionTargets };
