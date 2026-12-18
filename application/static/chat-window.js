import { EntityMap } from './entity-map.js';
import { chatOf } from './chat-entry.js';
import { directChanges } from './direct-changes.js';
import { changeAllowed } from './chat-states.js';
import { chatUrlOf } from './file-links.js';
import { isConversationId } from './ids.js';

const LIMIT = 500;
const PAGE = 100;
const NOTES = ['members', 'about'];
const BASES = ['message', 'call', 'recording', ...NOTES];
const AUTHORED = ['edit', 'delete', 'restore', 'end'];
const HOUR_MS = 60 * 60 * 1000;
const LAST_MINUTE_MS = 60 * 1000;

const scopeOf = (chat) => (isConversationId(chat) ? `direct:${chat}` : chat);

const commentsOf = (feed, post) => `${feed}/${post}`;

const placeOf = (scope) => {
  try {
    const { kind, mode, id, post } = chatOf(scope);
    const chat = kind === 'direct' ? id : `chat:${mode}:${id}`;
    return { kind, chat, post, isFeed: false };
  } catch {
    return null;
  }
};

// Undo works until an hour after the 5-minute period of the deletion
const dueOf = (period) =>
  period === 0 ? 0 : period + HOUR_MS - LAST_MINUTE_MS;

const mentionsOf = (list) => JSON.stringify(list ?? []);

const needsDelete = async (api, chat, { id, status }) => {
  if (status === 'confirmed') return true;
  if (status === 'unconfirmed') return false;
  const cancelled = await api.cancel({ chat, opId: id });
  return !cancelled;
};

const isBase = (item) => BASES.includes(item.type);

const byTime = (a, b) => {
  const left = a.body?.timestamp ?? a.period;
  const right = b.body?.timestamp ?? b.period;
  return left - right || (a.opId < b.opId ? -1 : Number(a.opId > b.opId));
};

const positionOf = (item) => (item.seq === 0 ? Infinity : item.seq);

const groupsOf = (positions) => {
  const groups = [];
  for (const seq of positions) {
    const group = groups.at(-1);
    if (group && seq - group.first < PAGE) group.last = seq;
    else groups.push({ first: seq, last: seq });
  }
  return groups;
};

const postOf = (body, place) => ({
  feed: place.chat,
  nick: body.nick,
  title: body.title ?? '',
  content: body.content,
  mentions: mentionsOf(body.mentions),
  timestamp: body.timestamp,
});

const messageOf = (body, place) => {
  if (place.isFeed) return postOf(body, place);
  const record = {
    chat: place.chat,
    nick: body.nick,
    content: body.content,
    mentions: mentionsOf(body.mentions),
    timestamp: body.timestamp,
  };
  const replyTo = body.replyTo ?? place.post;
  if (replyTo) record.replyTo = replyTo;
  if (body.quote) record.quote = body.quote;
  const forwarded = body.forwarded;
  if (forwarded) {
    record.forwarded = forwarded.op;
    record.origin = forwarded.nick;
    record.source = forwarded.chat;
  }
  return record;
};

const callOf = (body, place, item) => ({
  chat: place.chat,
  call: body.call,
  host: item.userId,
  nick: body.nick,
  title: body.title,
  timestamp: body.timestamp,
});

const recordingOf = (body, place) => ({
  chat: place.chat,
  call: body.call,
  nick: body.nick,
  timestamp: body.timestamp,
});

const noteOf = (body, place, item) => ({
  chat: place.chat,
  type: item.type,
  add: body?.add ?? [],
  remove: body?.remove ?? [],
  name: body?.name ?? '',
  timestamp: item.period || Date.now(),
});

const BUILD = {
  message: messageOf,
  call: callOf,
  recording: recordingOf,
  members: noteOf,
  about: noteOf,
};

const unreadableOf = (item, place) => ({
  chat: place.chat,
  nick: '',
  content: '',
  mentions: '[]',
  timestamp: item.period || Date.now(),
  unreadable: true,
});

const baseOf = (item, place) => {
  const isNote = NOTES.includes(item.type);
  const isOpen = item.body !== null || isNote;
  const value = isOpen
    ? BUILD[item.type](item.body, place, item)
    : unreadableOf(item, place);
  value.author = item.userId;
  value.device = item.deviceId;
  value.seq = item.seq;
  value.status = item.status;
  if (item.delivered) value.delivered = true;
  value.code = item.code;
  value.waits = item.waits ?? '';
  const type = typeof value.feed === 'string' ? 'post' : item.type;
  const entity = isNote ? 'note' : type;
  return { entity: isOpen ? entity : 'message', value };
};

const editOf = (record, { body }) => {
  record.content = body.content;
  record.edited = body.edited;
  if (body.title !== undefined) record.title = body.title;
  if (body.mentions !== undefined) record.mentions = mentionsOf(body.mentions);
};

const deleteOf = (record, item) => {
  record.deleted = item.body?.at ?? item.period;
  record.deletedBy = item.userId;
  record.mark = item.opId;
  record.markStatus = item.status;
};

const restoreOf = (record) => {
  record.deleted = undefined;
  record.deletedBy = '';
  record.mark = '';
  record.markStatus = '';
};

const endOf = (record, { body }) => {
  if (record.host === undefined) {
    record.stopped = body.at;
    return;
  }
  record.ended = body.at;
  record.peak = body.peak ?? 0;
  record.names = body.names ?? '';
};

const CHANGE = {
  edit: editOf,
  delete: deleteOf,
  restore: restoreOf,
  pin: (record) => {
    record.pinned = true;
  },
  unpin: (record) => {
    record.pinned = false;
  },
  end: endOf,
  react: (record, item, sets) => {
    sets.reactions.set(item.userId, item.body.reactions);
  },
  vote: (record, item, sets) => {
    sets.votes.set(item.userId, item.body.choices);
  },
};

const isAllowed = (change, base, record, chat) => {
  if (change.status === 'confirmed' || !AUTHORED.includes(change.type)) {
    return true;
  }
  const { deleted = 0, deletedBy = '' } = record;
  const state = { userId: base.userId, deleted, deletedBy };
  return changeAllowed(chat, state, change) === true;
};

const hideDeleted = (record) => {
  if (typeof record.deleted !== 'number') return;
  record.content = '';
  if (record.title !== undefined) record.title = '';
  record.mentions = '[]';
};

const filesOf = (target, base, record, scope) => {
  const files = base.body?.files ?? [];
  const rows = [];
  for (let index = 0; index < files.length; index++) {
    const file = files[index];
    const value = {
      chat: record.chat ?? record.feed,
      scope,
      blob: file.blob,
      details: file.details ?? '',
      message: target,
      author: base.userId,
      name: file.name,
      mime: file.mime,
      size: file.size,
      created: record.timestamp,
      index,
    };
    for (const name of ['width', 'height', 'duration', 'waveform']) {
      if (file[name] !== undefined) value[name] = file[name];
    }
    if (file.presentation) value.presentation = file.presentation;
    rows.push({ id: `${target}/${index}`, entity: 'file', value });
  }
  return rows;
};

const watchUrlOf = (file) => {
  const isVideo = file.mime.startsWith('video/');
  if (!isVideo || placeOf(file.scope) === null) return '';
  if (chatOf(file.scope).mode === 'closed') return '';
  const { scope: chat, message: operation, blob, details } = file;
  try {
    return chatUrlOf({ chat, operation, blob, details });
  } catch {
    return '';
  }
};

const reactionRows = (target, chat, reactions) => {
  const rows = [];
  for (const [author, names] of reactions) {
    for (const reaction of names) {
      const id = `${target}/${author}/${reaction}`;
      const value = { chat, message: target, author, reaction, active: true };
      rows.push({ id, entity: 'reaction', value });
    }
  }
  return rows;
};

const voteRows = (target, chat, votes) => {
  const rows = [];
  for (const [author, choices] of votes) {
    for (const { label, occurrence } of choices) {
      const id = `${target}/${author}/${occurrence}/${label}`;
      const value = { chat, message: target, author, label, occurrence };
      value.active = true;
      rows.push({ id, entity: 'vote', value });
    }
  }
  return rows;
};

class ChatWindow {
  #api;
  #limit;
  #place;
  #info;
  #rows = new EntityMap();
  #items = new Map();
  #changes = new Map();
  #derived = new Map();
  #orders = new Map();
  #order = 0;
  #queue = Promise.resolve();
  #closed = false;

  constructor({ api, scope, limit = LIMIT, isFeed = false }) {
    this.#api = api;
    this.#limit = limit;
    const place = placeOf(scope);
    this.#place = place && { ...place, isFeed: isFeed && place.post === '' };
    this.#info = this.#place ? chatOf(scope) : null;
    this.scope = scope;
    this.chat = this.#place?.chat ?? '';
    this.post = this.#place?.post ?? '';
    this.head = { seq: 0, shown: 0, read: 0 };
    this.first = 0;
    this.last = 0;
    this.more = { before: false, after: false };
    this.missing = [];
    this.problem = '';
    this.loaded = false;
  }

  get #direct() {
    return this.#info?.kind === 'direct';
  }

  get isFeed() {
    return this.#place?.isFeed ?? false;
  }

  static of(scope, items, isFeed = false) {
    const filled = new ChatWindow({ api: null, scope, isFeed });
    filled.#fill(items, []);
    return filled;
  }

  get size() {
    return this.#bases().length;
  }

  keys(entity) {
    return this.#rows.keys(entity);
  }

  get(id) {
    return this.#rows.get(id)?.value ?? null;
  }

  has(id) {
    return this.#rows.has(id);
  }

  itemOf(opId) {
    return this.#items.get(opId) ?? null;
  }

  newest() {
    return this.#run(() => this.#newest());
  }

  older() {
    return this.#run(() => this.#older());
  }

  newer() {
    return this.#run(() => this.#newer());
  }

  around(opId) {
    return this.#run(async () => {
      if (this.#rows.has(opId)) return true;
      const page = await this.#read({ around: opId, limit: PAGE });
      if (!page) return false;
      this.#replace(page);
      return this.#rows.has(opId);
    });
  }

  apply(event) {
    return this.#run(async () => {
      if (event.reset) {
        this.problem = '';
        return this.#newest();
      }
      this.head = event.head;
      for (const group of groupsOf(this.#changed(event))) {
        await this.#reload(group);
      }
      if (this.#direct) {
        this.#setPending(event.pending, event.related);
        this.#trim(1);
        return true;
      }
      const isNewer = event.seqs.some((seq) => seq > this.last);
      if (this.last === 0 && this.head.seq > 0) await this.#newest();
      else if (isNewer && !this.more.after) await this.#forward();
      this.#setPending(event.pending, event.related);
      return true;
    });
  }

  settled() {
    return this.#run(() => true);
  }

  close() {
    this.#closed = true;
    this.#clear();
  }

  #run(task) {
    const result = this.#queue.then(() => (this.#closed ? false : task()));
    this.#queue = result.catch(() => {});
    return result;
  }

  async #read(args) {
    if (!this.#api) return null;
    try {
      const page = await this.#api.page({ chat: this.scope, ...args });
      return this.#closed ? null : page;
    } catch (error) {
      if (error?.code !== 'EREWRITTEN') throw error;
      this.problem = 'rewritten';
      return null;
    }
  }

  async #newest() {
    const page = await this.#read({ limit: PAGE });
    if (!page) return false;
    this.#replace(page);
    return true;
  }

  async #older() {
    if (!this.more.before) return false;
    const before = this.#direct ? this.#bases()[0]?.opId : this.first;
    const page = await this.#read({ before, limit: PAGE });
    if (!page) return false;
    const { after } = this.more;
    this.#take(page);
    const confirmed = page.items.filter((item) => item.seq > 0);
    if (confirmed.length > 0) this.first = confirmed[0].seq;
    this.more = { before: page.more.before, after };
    this.#trim(-1);
    return true;
  }

  async #newer() {
    const after = this.#direct ? this.#bases().at(-1)?.opId : this.last;
    const page = await this.#read({ after, limit: PAGE });
    if (!page) return false;
    const { before } = this.more;
    this.#take(page);
    const confirmed = page.items.filter((item) => item.seq > 0);
    if (confirmed.length > 0) this.last = confirmed.at(-1).seq;
    if (this.first === 0 && confirmed.length > 0) {
      this.first = confirmed[0].seq;
    }
    this.more = { before, after: page.more.after };
    this.#trim(1);
    return true;
  }

  #forward() {
    const isFar = this.head.seq - this.last > PAGE;
    return isFar || !this.loaded ? this.#newest() : this.#newer();
  }

  #changed({ seqs, targets = [] }) {
    const changed = new Set();
    for (const seq of seqs) {
      const inside = seq >= this.first && seq <= this.last;
      if (this.#direct || inside) changed.add(seq);
    }
    for (const target of targets) {
      const seq = this.#items.get(target)?.seq ?? 0;
      if (seq > 0) changed.add(seq);
    }
    return [...changed].sort((a, b) => a - b);
  }

  async #reload({ first, last }) {
    const limit = last - first + 1;
    const page = await this.#read({ after: first - 1, limit });
    if (!page) return;
    this.head = page.head;
    const items = this.#direct ? this.#inside(page.items) : page.items;
    this.#fill(items, page.related);
  }

  #inside(items) {
    const bases = this.#bases();
    if (bases.length === 0) return items;
    return items.filter((item) => {
      if (!isBase(item) || this.#items.has(item.opId)) return true;
      if (this.more.before && byTime(item, bases[0]) < 0) return false;
      if (this.more.after && byTime(item, bases.at(-1)) > 0) return false;
      return true;
    });
  }

  #replace(page) {
    this.#clear();
    this.#take(page);
    const confirmed = page.items.filter((item) => item.seq > 0);
    this.first = confirmed[0]?.seq ?? 0;
    this.last = confirmed.at(-1)?.seq ?? 0;
    this.more = { before: page.more.before, after: page.more.after };
    this.loaded = true;
    if (this.#direct) this.#trim(1);
  }

  #take(page) {
    this.head = page.head;
    this.missing = page.missing;
    this.problem = '';
    this.#fill(page.items, page.related);
  }

  #fill(items, related) {
    const touched = new Set();
    for (const item of items) {
      if (isBase(item)) this.#addBase(item, touched);
    }
    for (const item of items.concat(related)) {
      if (!isBase(item)) this.#addChange(item, touched);
    }
    for (const target of touched) this.#fold(target);
  }

  #addBase(item, touched) {
    this.#items.set(item.opId, item);
    this.#note(item);
    touched.add(item.opId);
  }

  #addChange(item, touched) {
    const { target } = item;
    if (!this.#items.has(target) || !isBase(this.#items.get(target))) return;
    this.#items.set(item.opId, item);
    this.#note(item);
    const changes = this.#changes.get(target) ?? new Set();
    changes.add(item.opId);
    this.#changes.set(target, changes);
    touched.add(target);
  }

  #note(item) {
    if (this.#orders.has(item.opId)) return;
    this.#orders.set(item.opId, this.#order);
    this.#order += 1;
  }

  #setPending(pending, related = []) {
    const kept = new Set(pending.map((item) => item.opId));
    for (const [opId, item] of this.#items) {
      if (item.status === 'confirmed' || kept.has(opId)) continue;
      if (isBase(item)) this.#drop(opId);
      else this.#dropChange(item);
    }
    const waiting = (item) => !this.#items.get(item.opId)?.seq;
    const items = pending.filter(waiting);
    this.#fill(this.#direct ? this.#inside(items) : items, related);
  }

  #forgetChange = (item) => {
    this.#items.delete(item.opId);
    this.#orders.delete(item.opId);
    this.#changes.get(item.target)?.delete(item.opId);
  };

  #dropChange(item) {
    this.#forgetChange(item);
    this.#fold(item.target);
  }

  #bases() {
    const bases = [];
    for (const item of this.#items.values()) {
      if ((this.#direct || item.seq > 0) && isBase(item)) bases.push(item);
    }
    if (this.#direct) return bases.sort(byTime);
    return bases.sort((a, b) => a.seq - b.seq);
  }

  #trim(direction) {
    const bases = this.#bases();
    const extra = bases.length - this.#limit;
    if (this.#direct) {
      if (extra > 0) {
        const from = direction < 0 ? this.#limit : 0;
        for (const item of bases.splice(from, extra)) this.#drop(item.opId);
        if (direction < 0) this.more.after = true;
        else this.more.before = true;
      }
      const seqs = bases.map((item) => item.seq).filter((seq) => seq > 0);
      this.first = seqs.length ? Math.min(...seqs) : 0;
      this.last = Math.max(0, ...seqs);
      return;
    }
    if (extra <= 0) return;
    const isNewestDropped = direction < 0;
    const dropped = isNewestDropped
      ? bases.slice(bases.length - extra)
      : bases.slice(0, extra);
    for (const item of dropped) this.#drop(item.opId);
    if (isNewestDropped) {
      this.last = bases[bases.length - extra - 1].seq;
      this.more.after = true;
    } else {
      this.first = bases[extra].seq;
      this.more.before = true;
    }
  }

  #drop(opId) {
    for (const change of this.#changes.get(opId) ?? []) {
      this.#items.delete(change);
      this.#orders.delete(change);
    }
    this.#changes.delete(opId);
    this.#items.delete(opId);
    this.#orders.delete(opId);
    this.#forget(opId);
  }

  #clear() {
    this.#rows.clear();
    this.#items.clear();
    this.#changes.clear();
    this.#derived.clear();
    this.#orders.clear();
  }

  #forget(target) {
    this.#rows.delete(target);
    for (const id of this.#derived.get(target) ?? []) this.#rows.delete(id);
    this.#derived.delete(target);
  }

  #byPosition = (a, b) =>
    positionOf(a) - positionOf(b) ||
    this.#orders.get(a.opId) - this.#orders.get(b.opId);

  #fold(target) {
    this.#forget(target);
    const base = this.#items.get(target);
    if (!base) return;
    const place = this.#place;
    const { entity, value } = baseOf(base, place);
    value.order = this.#orders.get(target);
    const sets = { reactions: new Map(), votes: new Map() };
    const ids = this.#changes.get(target) ?? [];
    const changes = Array.from(ids, (id) => this.#items.get(id));
    let removal = 0;
    changes.sort(this.#byPosition);
    const selected = this.#direct
      ? directChanges(base, changes, this.#forgetChange)
      : changes;
    for (const change of selected) {
      const apply = CHANGE[change.type];
      const isReadable = change.body !== null || change.type === 'delete';
      const isTrusted = isAllowed(change, base, value, this.#info);
      if (apply && isReadable && isTrusted) {
        apply(value, change, sets);
        if (change.type === 'delete') removal = change.period;
      }
    }
    if (typeof value.deleted === 'number') value.due = dueOf(removal);
    hideDeleted(value);
    this.#rows.set(target, { entity, value });
    const chat = value.chat ?? value.feed;
    const rows = filesOf(target, base, value, this.scope)
      .concat(reactionRows(target, chat, sets.reactions))
      .concat(voteRows(target, chat, sets.votes));
    for (const row of rows) {
      this.#rows.set(row.id, { entity: row.entity, value: row.value });
    }
    this.#derived.set(
      target,
      rows.map((row) => row.id),
    );
  }
}

export { ChatWindow, scopeOf, commentsOf, placeOf, dueOf, watchUrlOf, PAGE };
export { needsDelete };
