import { isPair } from './pair.js';
import { same, settle } from './contributions.js';
import { isRandomId } from './ids.js';
import { MAX_LENGTH as MAX_FILE_LENGTH } from './file-manifest.js';
import { MAX_PHOTO_SIZE, PROFILE_PHOTO } from './hosted-profile-photo.js';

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

const REACTION_NAMES = Object.keys(REACTIONS).concat('done');
const ICONS = { chat: '💬', feed: '📢' };
const CHANNELS = ['feed', 'chat'];
const TIMELINE = ['message', 'post'];
const VISIBILITY = ['unlisted', 'public'];
const GENERAL = 'general';
const MAX_LENGTH = 4096;
const TEXT_LENGTH = 65536;
const QUOTE_LENGTH = 300;
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const MAX_AVATAR = 24 * 1024;
const PROOF_LENGTH = 1024;
const PHOTO = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;
const CHECKSUM = /^[0-9a-f]{64}$/;
const VOTE_ID = /^vote-[0-9a-f]{64}$/;
const MAX_TARGET = 128;
const ICON_PREFIX = /^(\p{Extended_Pictographic}\S*)\s+(.+)$/u;

const isAvatar = (value) =>
  typeof value === 'string' &&
  value.length <= MAX_AVATAR &&
  (value === '' || PHOTO.test(value));

const isFeedComment = (data) => {
  const replyTo = data?.replyTo;
  return (
    typeof replyTo === 'string' &&
    replyTo.length > 0 &&
    replyTo.length <= 128 &&
    !replyTo.includes(':')
  );
};

const isAttachmentParent = (record, channel, feed) => {
  if (record?.entity === 'message' && record.data?.chat === channel) {
    return !feed || isFeedComment(record.data);
  }
  return feed && record?.entity === 'post' && record.data?.feed === channel;
};

const MAX_MENTION_TARGETS = 128;
const MENTION_TAG = /^[@#][\p{L}\p{M}\p{N}_-]{1,100}$/u;
const MENTION_PEER = /^[a-z0-9-]{1,64}$/i;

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

const TYPES = {
  string: (value) => typeof value === 'string' && value.length <= MAX_LENGTH,
  proof: (value) => typeof value === 'string' && value.length <= PROOF_LENGTH,
  text: (value) => typeof value === 'string' && value.length <= TEXT_LENGTH,
  quote: (value) => typeof value === 'string' && value.length <= QUOTE_LENGTH,
  number: (value) => typeof value === 'number',
  mentions: (value) => readMentionTargets(value) !== null,
  occurrence: (value) =>
    Number.isSafeInteger(value) && value >= 0 && value <= TEXT_LENGTH,
  boolean: (value) => typeof value === 'boolean',
  video: (value) =>
    typeof value === 'string' && /^[0-9a-f]{64}\.[0-9a-f]{64}$/.test(value),
  videoDuration: (value) => Number.isSafeInteger(value) && value >= 0,
  checksum: (value) => typeof value === 'string' && CHECKSUM.test(value),
  photoChecksum: (value) =>
    typeof value === 'string' && (value === '' || CHECKSUM.test(value)),
  photoSize: (value) =>
    Number.isSafeInteger(value) && value >= 0 && value <= MAX_PHOTO_SIZE,
  fileId: isRandomId,
  fileLength: (value) =>
    Number.isSafeInteger(value) && value > 0 && value <= MAX_FILE_LENGTH,
  avatar: isAvatar,
  waveform: (value) =>
    typeof value === 'string' && /^[0-9a-f]{0,48}$/.test(value),
  size: (value) =>
    Number.isSafeInteger(value) && value > 0 && value <= MAX_FILE_SIZE,
};

const CHANNEL = {
  name: 'string',
  icon: 'string',
  description: 'string',
  owner: 'string',
  proof: 'proof',
  created: 'number',
};

const VIDEO_POST = {
  video: 'video',
  videoTitle: 'string',
  videoPoster: 'boolean',
  videoDuration: 'videoDuration',
};

const FIELDS = {
  author: { nick: 'string', avatar: 'avatar', created: 'number' },
  [PROFILE_PHOTO]: {
    chat: 'string',
    author: 'string',
    proof: 'proof',
    timestamp: 'number',
    active: 'boolean',
    checksum: 'photoChecksum',
    size: 'photoSize',
    width: 'number',
    height: 'number',
  },
  chat: CHANNEL,
  feed: CHANNEL,
  folder: { ...CHANNEL, parent: 'string', visibility: VISIBILITY },
  entry: { folder: 'string', item: 'string', active: 'boolean' },
  message: {
    ...VIDEO_POST,
    chat: 'string',
    author: 'string',
    proof: 'proof',
    nick: 'string',
    content: 'string',
    mentions: 'mentions',
    timestamp: 'number',
    replyTo: 'string',
    quote: 'quote',
    forwarded: 'string',
    origin: 'string',
    edited: 'number',
    deleted: 'number',
    pinned: 'boolean',
  },
  post: {
    ...VIDEO_POST,
    feed: 'string',
    author: 'string',
    proof: 'proof',
    nick: 'string',
    title: 'string',
    content: 'text',
    mentions: 'mentions',
    timestamp: 'number',
    edited: 'number',
    pinned: 'boolean',
  },
  call: {
    chat: 'string',
    host: 'string',
    nick: 'string',
    title: 'string',
    timestamp: 'number',
    ended: 'number',
    peak: 'number',
    names: 'string',
  },
  recording: {
    chat: 'string',
    call: 'string',
    author: 'string',
    nick: 'string',
    timestamp: 'number',
    stopped: 'number',
  },
  contactRequest: {
    chat: 'string',
    author: 'string',
    nick: 'string',
    state: ['requested', 'accepted', 'declined'],
  },
  file: {
    chat: 'string',
    message: 'string',
    author: 'string',
    proof: 'proof',
    name: 'string',
    mime: 'string',
    size: 'size',
    checksum: 'checksum',
    fileId: 'fileId',
    length: 'fileLength',
    presentation: ['voice', 'circle'],
    waveform: 'waveform',
    width: 'number',
    height: 'number',
    created: 'number',
  },
  vote: {
    chat: 'string',
    message: 'string',
    author: 'string',
    label: 'text',
    occurrence: 'occurrence',
    active: 'boolean',
  },
  reaction: {
    chat: 'string',
    message: 'string',
    author: 'string',
    reaction: REACTION_NAMES,
    active: 'boolean',
  },
};

const isField = (fields, key, value) => {
  if (!Object.hasOwn(fields, key)) return false;
  const type = fields[key];
  if (Array.isArray(type)) return type.includes(value);
  return TYPES[type](value);
};

const isReactions = (reactions) => {
  if (!reactions || typeof reactions !== 'object') return false;
  const isTagged = Boolean(reactions.$lww || reactions.$counter);
  if (Array.isArray(reactions) || isTagged) return false;
  for (const name in reactions) {
    if (!REACTION_NAMES.includes(name)) return false;
    if (!reactions[name].$counter) return false;
  }
  return true;
};

const isReactionCounts = (value) =>
  value &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.entries(value).every(
    ([name, count]) =>
      REACTION_NAMES.includes(name) && Number.isSafeInteger(count),
  );

const checkFields = (delta, tagged) => {
  const { entity, target, data } = delta;
  if (!Object.hasOwn(FIELDS, entity)) return false;
  if (
    entity === 'vote' &&
    (!VOTE_ID.test(target) ||
      Object.keys(data).length !== Object.keys(FIELDS.vote).length)
  ) {
    return false;
  }
  const fields = FIELDS[entity];
  const hasReactions = TIMELINE.includes(entity);
  if (Object.hasOwn(data, 'quote') && !Object.hasOwn(data, 'replyTo')) {
    return false;
  }
  if (Object.hasOwn(data, 'origin') && !Object.hasOwn(data, 'forwarded')) {
    return false;
  }
  for (const key in data) {
    const node = data[key];
    const isReaction = hasReactions && key === 'reactions';
    const value = tagged ? node?.$lww?.value : node;
    if (isReaction && tagged) {
      if (!isReactions(node)) return false;
      continue;
    }
    const isValid = isReaction
      ? isReactionCounts(node)
      : isField(fields, key, value);
    if (!isValid) return false;
  }
  return true;
};

const validate = (delta) => checkFields(delta, true);
const isTarget = (target) =>
  typeof target === 'string' &&
  target.length > 0 &&
  target.length <= MAX_TARGET;

const validateValue = (entity, target, data) =>
  isTarget(target) && checkFields({ entity, target, data }, false);

const isFeed = (replica, id) => replica.keys('feed').some((key) => key === id);

const isPost = (record) => typeof record.feed === 'string';

const entityOf = (record) => (isPost(record) ? 'post' : 'message');

const containerOf = (record) => record.feed ?? record.chat;

const parseTitle = (text, entity) => {
  const title = text.trim();
  const match = title.match(ICON_PREFIX);
  if (!match) return { icon: ICONS[entity], name: title };
  return { icon: match[1], name: match[2] };
};

const saveAuthor = (replica, peer, nick, avatar = '') => {
  const author = replica.get(peer);
  const fields = {};
  if (!author) fields.created = Date.now();
  if (author?.nick !== nick) fields.nick = nick;
  const change = Object.keys(fields).length
    ? replica.assign('author', peer, fields)
    : null;
  return (author?.avatar ?? '') === avatar
    ? change
    : replica.assign('author', peer, { avatar });
};

const createChannel = (replica, entity, channel) => {
  const { id, name, icon, owner, created } = channel;
  return replica.assign(entity, id, { name, icon, owner, created });
};

const describe = (replica, entity, id, description) =>
  replica.assign(entity, id, { description });

const videoFields = (record) => {
  const { video, videoTitle, videoPoster, videoDuration } = record;
  if (!video) return {};
  return { video, videoTitle, videoPoster, videoDuration };
};

const putMentions = (replica, id, fields, mentions) => {
  if (
    mentions !== undefined &&
    (mentions !== '[]' || replica.get(id)?.mentions)
  ) {
    fields.mentions = mentions;
  }
};

const createMessage = (replica, message) => {
  const { id, chat, author, nick, content, timestamp } = message;
  const fields = { chat, author, nick, content, timestamp };
  if (message.replyTo) fields.replyTo = message.replyTo;
  if (message.quote && message.replyTo) fields.quote = message.quote;
  if (message.forwarded) {
    fields.forwarded = message.forwarded;
    fields.origin = message.origin ?? '';
  }
  putMentions(replica, id, fields, message.mentions);
  return replica.assign('message', id, { ...fields, ...videoFields(message) });
};

const editMessage = (replica, id, { content, edited, mentions }) => {
  const fields = { content, edited };
  putMentions(replica, id, fields, mentions);
  return replica.assign('message', id, fields);
};

const deleteMessage = (replica, record, deleted) => {
  const fields = { content: '', deleted };
  if (record.pinned) fields.pinned = false;
  return replica.assign('message', record.id, fields);
};

const createPost = (replica, post) => {
  const { id, feed, author, nick, title, content, timestamp } = post;
  const fields = { feed, author, nick, title, content, timestamp };
  putMentions(replica, id, fields, post.mentions);
  return replica.assign('post', id, { ...fields, ...videoFields(post) });
};

const editPost = (replica, id, { title, content, edited, mentions }) => {
  const fields = { title, content, edited };
  putMentions(replica, id, fields, mentions);
  return replica.assign('post', id, fields);
};

const setVote = (replica, id, vote) => replica.assign('vote', id, vote);

const startCall = (replica, record) => {
  const { id, chat, host, nick, title, timestamp } = record;
  const fields = { chat, host, nick, timestamp };
  if (title) fields.title = title;
  return replica.assign('call', id, fields);
};

const endCall = (replica, id, { ended, peak, names }) => {
  const clipped = names.slice(0, MAX_LENGTH);
  return replica.assign('call', id, { ended, peak, names: clipped });
};

const startRecording = (replica, record) => {
  const { id, chat, call, author, nick, timestamp, stopped } = record;
  const fields = { chat, call, author, nick, timestamp };
  if (typeof stopped === 'number') fields.stopped = stopped;
  return replica.assign('recording', id, fields);
};

const stopRecording = (replica, id, { stopped }) =>
  replica.assign('recording', id, { stopped });

const attachFile = (replica, file) => {
  const { id, chat, message, author, name, mime, size, checksum } = file;
  const { width, height, created } = file;
  const fields = { chat, message, author, name, mime, size, checksum, created };
  const isSized = Number.isFinite(width) && Number.isFinite(height);
  const sized = isSized ? { ...fields, width, height } : fields;
  if (file.presentation) {
    sized.presentation = file.presentation;
    sized.waveform = file.waveform ?? '';
  }
  return replica.assign('file', id, sized);
};

const setReaction = (replica, fields) => {
  const { chat, message, author, reaction, active } = fields;
  const id = `${message}/${author}/${reaction}`;
  const record = { chat, message, author, reaction, active };
  return replica.assign('reaction', id, record);
};

const pin = (replica, record, pinned) =>
  replica.assign(entityOf(record), record.id, { pinned });

const byCreated = (a, b) => a.created - b.created || (a.name > b.name ? 1 : -1);
const byTime = (a, b) => a.timestamp - b.timestamp;

const listChannels = (replica, entity) => {
  const channels = [];
  for (const id of replica.keys(entity)) {
    const record = replica.get(id);
    if (record.name !== undefined) channels.push({ id, entity, ...record });
  }
  return channels.toSorted(byCreated);
};

const listAuthors = (replica) => {
  const authors = [];
  for (const id of replica.keys('author')) {
    const record = replica.get(id);
    if (record.nick !== undefined) authors.push({ id, ...record });
  }
  return authors;
};

const isDeleted = (record) => typeof record.deleted === 'number';

const isKept = (id, replies, kept) => {
  if (kept.has(id)) return kept.get(id);
  kept.set(id, false);
  const thread = replies.get(id) ?? [];
  const isShown = (reply) =>
    !isDeleted(reply) || isKept(reply.id, replies, kept);
  const result = thread.some(isShown);
  kept.set(id, result);
  return result;
};

const dropDeleted = (messages, records, replies) => {
  const kept = new Map();
  const dropped = new Set();
  for (const message of messages) {
    if (!isDeleted(message)) continue;
    if (!isKept(message.id, replies, kept)) dropped.add(message.id);
  }
  if (dropped.size === 0) return messages;
  for (const id of dropped) records.delete(id);
  for (const parent of replies.keys()) {
    const thread = replies.get(parent);
    const shown = thread.filter((reply) => !dropped.has(reply.id));
    if (shown.length > 0) replies.set(parent, shown);
    else replies.delete(parent);
  }
  return messages.filter((message) => !dropped.has(message.id));
};

const threadsOf = (replica, chat) => {
  if (!replica) return { items: [], records: new Map(), replies: new Map() };
  const posts = [];
  const messages = [];
  const records = new Map();
  const replies = new Map();
  for (const id of replica.keys('post')) {
    const record = replica.get(id);
    const isShown = record.feed === chat && record.timestamp !== undefined;
    if (!isShown) continue;
    const post = { id, ...record };
    posts.push(post);
    records.set(id, post);
  }
  for (const id of replica.keys('message')) {
    const record = replica.get(id);
    const isShown = record.chat === chat && record.timestamp !== undefined;
    if (!isShown) continue;
    const message = { id, ...record };
    messages.push(message);
    records.set(id, message);
    if (!record.replyTo) continue;
    const thread = replies.get(record.replyTo) ?? [];
    thread.push(message);
    replies.set(record.replyTo, thread);
  }
  const calls = [];
  const isFeedChannel = isFeed(replica, chat);
  if (!isFeedChannel) {
    for (const id of replica.keys('call')) {
      const record = replica.get(id);
      const hasTime = typeof record.timestamp === 'number';
      const isShown = record.chat === chat && hasTime;
      if (!isShown) continue;
      const call = { id, kind: 'call', ...record };
      calls.push(call);
      records.set(id, call);
    }
  }
  const recordings = [];
  if (!isFeedChannel) {
    for (const id of replica.keys('recording')) {
      const record = replica.get(id);
      const hasTime = typeof record.timestamp === 'number';
      const isShown = record.chat === chat && hasTime;
      const isDraft = record.call === '' && !Number.isFinite(record.stopped);
      if (!isShown || isDraft) continue;
      const recording = { id, kind: 'recording', ...record };
      recordings.push(recording);
      records.set(id, recording);
    }
  }
  for (const thread of replies.values()) thread.sort(byTime);
  const shownMessages = dropDeleted(messages, records, replies);
  const timeline = shownMessages.concat(calls, recordings);
  const shown = isFeedChannel ? posts : timeline;
  return { items: shown.toSorted(byTime), records, replies };
};

const lineageOf = (records, id) => {
  const lineage = [];
  let record = records.get(id);
  while (record && !lineage.includes(record.id)) {
    lineage.push(record.id);
    record = records.get(record.replyTo);
  }
  return lineage;
};

const attachmentsOf = (replica, chat) => {
  const attachments = new Map();
  for (const id of replica.keys('file')) {
    const record = replica.get(id);
    const protectedFile = isPair(chat) && record.fileId !== undefined;
    const isShown =
      record.chat === chat && (record.checksum !== undefined || protectedFile);
    if (!isShown) continue;
    const files = attachments.get(record.message) ?? [];
    const size = protectedFile ? record.length : record.size;
    files.push({ id, ...record, size });
    attachments.set(record.message, files);
  }
  for (const files of attachments.values()) files.sort(byCreated);
  return attachments;
};

const reactionsOf = (replica, chat, resolve = same) => {
  const items = [];
  for (const id of replica.keys('reaction')) {
    const record = replica.get(id);
    if (record.chat !== chat) continue;
    const user = resolve(record.author);
    const { message, reaction, active } = record;
    const slot = JSON.stringify([message, reaction]);
    const canonical = user === record.author;
    items.push({ slot, user, canonical, active: active === true });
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

const isOwnBy = (reader) =>
  reader instanceof Set ? (author) => reader.has(author) : (a) => a === reader;

const countOthers = (unread, replica, entity, field, others) => {
  for (const id of replica.keys(entity)) {
    const record = replica.get(id);
    const chat = record.chat;
    const isOthers = !others.isOwn(record[field]);
    const isNew = record.timestamp > others.readAt(chat);
    if (chat === undefined || !isOthers || !isNew) continue;
    unread.set(chat, (unread.get(chat) ?? 0) + 1);
  }
};

const unreadOf = (replica, reader, readAt) => {
  const unread = new Map();
  const isOwn = isOwnBy(reader);
  for (const entity of TIMELINE) {
    for (const id of replica.keys(entity)) {
      const record = replica.get(id);
      const chat = containerOf(record);
      const isOthers = !isOwn(record.author);
      const isNew = record.timestamp > readAt(chat);
      const isShown = isOthers && isNew && !isDeleted(record);
      if (chat === undefined || !isShown) continue;
      unread.set(chat, (unread.get(chat) ?? 0) + 1);
    }
  }
  const others = { isOwn, readAt };
  countOthers(unread, replica, 'call', 'host', others);
  countOthers(unread, replica, 'recording', 'author', others);
  return unread;
};

const activityOf = (replica) => {
  const activity = new Map();
  const entities = TIMELINE.concat(['call', 'recording']);
  for (const entity of entities) {
    for (const id of replica.keys(entity)) {
      const record = replica.get(id);
      const chat = containerOf(record);
      const { timestamp } = record;
      if (chat === undefined || timestamp === undefined) continue;
      const last = activity.get(chat) ?? 0;
      if (timestamp > last) activity.set(chat, timestamp);
    }
  }
  return activity;
};

export { REACTIONS, ICONS, CHANNELS, TIMELINE, GENERAL };
export {
  MAX_LENGTH,
  TEXT_LENGTH,
  QUOTE_LENGTH,
  MAX_FILE_SIZE,
  validate,
  validateValue,
};
export { isPair, byTime };
export { channelName as labelOf } from './names.js';
export { isFeed, isPost, containerOf, parseTitle };
export { isFeedComment, isAttachmentParent };
export { saveAuthor, createChannel, describe };
export { isAvatar };
export { createMessage, editMessage, deleteMessage, isDeleted };
export { createPost, editPost, setVote, startCall, endCall };
export { startRecording, stopRecording };
export { attachFile, setReaction, pin };
export { listChannels, listAuthors, activityOf };
export { threadsOf, lineageOf };
export { attachmentsOf, reactionsOf, unreadOf };
export { MAX_MENTION_TARGETS, readMentionTargets };
export {
  PROFILE_PHOTO,
  isProfilePhotoReference,
  isProfileJpeg,
} from './hosted-profile-photo.js';
