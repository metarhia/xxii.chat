import { chatOf, isChat, isListed, isRostered } from './chat-entry.js';
import { shownAs, ROLES } from './chat-entry.js';
import { NAME_LENGTH, MESSAGE_LENGTH } from './chat-entry.js';
import { membersRule } from './chat-states.js';
import { isUserId } from './ids.js';
import { pairFor } from './pair.js';
import { avatarOf, colorOf, initialsOf, showPhoto } from './avatar.js';
import { PHOTO_NAME, PHOTO_SIDE } from './avatar.js';
import { holdFile } from './file-client.js';
import { fileUrlOf } from './file-playback.js';
import { askConfirm } from './confirm-dialog.js';
import { isBlocked } from './collections-store.js';
import { formatList, t } from './locale.js';
import { button, dateOf, dayOf, element, labeled, optionOf } from './view.js';
import { readJson, showHosted, writeJson } from './view.js';

const ACCEPTED = 'accepted-groups';
const BLOCKED = 'blocked-contacts';
const CONTACTS = 'contacts';
const FOLLOWING = 'subscriptions';
const LEAVING = 'xxii:leaving-groups';
const BEFORE_JOINING = 'chat/before-joining';
const PHOTO_MIME = 'image/jpeg';
const NOTE_TYPES = ['members', 'about'];
const WRITERS = ['owner', 'admin', 'member'];
const LEADERS = ['owner', 'admin'];
const NAMED = 3;
const CLOSED_LIMIT = 1000;
const CLOSED_NEAR = 900;
const FULL = 'chat.groups.full';

const ROLE_LABELS = {
  owner: 'chat.groups.role.owner',
  admin: 'chat.groups.role.admin',
  member: 'chat.groups.role.member',
  reader: 'chat.groups.role.reader',
};

const OWN_ROLES = {
  owner: 'chat.groups.own.owner',
  admin: 'chat.groups.own.admin',
  member: 'chat.groups.own.member',
  reader: 'chat.groups.own.reader',
};

const REMOVED = 'chat.groups.removed';
const EARLY = 'chat.groups.early';

const MODE_TEXTS = {
  'chat:open': 'chat.groups.mode.chatOpen',
  'feed:open': 'chat.groups.mode.feedOpen',
  'feed:ordinary': 'chat.groups.mode.feedOrdinary',
  'comments:open': 'chat.groups.mode.commentsOpen',
  'comments:ordinary': 'chat.groups.mode.commentsOrdinary',
  'direct:closed': 'chat.groups.mode.direct',
  'group:ordinary': 'chat.groups.mode.groupOrdinary',
  'group:closed': 'chat.groups.mode.groupClosed',
};

const TITLES = {
  chat: 'chat.groups.new.chat',
  group: 'chat.groups.new.group',
  feed: 'chat.groups.new.feed',
};
const ICONS = { chat: '💬', group: '👥', feed: '📢' };
const UNNAMED = {
  chat: 'chat.groups.unnamed.chat',
  group: 'chat.groups.unnamed.group',
  feed: 'chat.groups.unnamed.feed',
};
const ENTRIES = { chat: 'everybody', group: 'invited', feed: 'everybody' };
const WRITERS_OF = { chat: 'all', group: 'all', feed: 'leaders' };

const READABLE = [
  ['yes', 'chat.groups.readable.yes', 'chat.groups.readable.yes.note'],
  ['no', 'chat.groups.readable.no', 'chat.groups.readable.no.note'],
];

const ENTRY = [
  ['invited', 'chat.groups.entry.invited', 'chat.groups.entry.invited.note'],
  [
    'everybody',
    'chat.groups.entry.everybody',
    'chat.groups.entry.everybody.note',
  ],
];

const OPEN_NOTE = 'chat.groups.openNote';
const FEED_NOTE = 'chat.groups.feedNote';
const FIXED_NOTE = 'chat.groups.fixedNote';

const REFUSALS = {
  'entry/admission': 'chat.groups.refuse.admission',
  'entry/role': 'chat.groups.refuse.role',
  'entry/member': 'chat.groups.refuse.member',
  'entry/owner': 'chat.groups.refuse.owner',
  'entry/prior': 'chat.groups.refuse.prior',
  'entry/accounts': FULL,
  'chats/unknown': 'chat.groups.refuse.unknown',
};

const STATUS_NOTES = {
  pending: 'chat.groups.status.pending',
  failed: 'chat.groups.status.failed',
};

const ACTIONS = {
  accept: (groups, chat) => groups.accept(chat),
  leave: (groups, chat) => groups.leave(chat),
  delete: (groups, chat) => groups.forget(chat),
};

const modeOf = (scope) => (isChat(scope) ? chatOf(scope).mode : '');

const isClosed = (scope) => modeOf(scope) === 'closed';

const modeText = (scope, writers = 'all') => {
  if (!isChat(scope)) return '';
  const shown = shownAs({ scope, writers });
  const key = MODE_TEXTS[`${shown}:${modeOf(scope)}`];
  return key ? t(key) : '';
};

const placesText = (chat, count) => {
  if (!isClosed(chat) || count < CLOSED_NEAR) return '';
  if (count >= CLOSED_LIMIT) return t(FULL);
  return t('chat.groups.places', { count });
};

const refusalOf = ({ code }) => {
  if (REFUSALS[code]) return t(REFUSALS[code]);
  return t('chat.groups.refuse.other', { code }).trim();
};

const allows = (own, me, target, current, change) => {
  const roles = new Map([[me, own]]);
  if (current !== null && target !== me) roles.set(target, current);
  const counted = { roles, owners: Infinity };
  return membersRule(counted, me, change).code === '';
};

const mayAdd = (own, me, role) =>
  allows(own, me, '', null, { add: [{ userId: '', role }], remove: [] });

const maySet = (own, me, { userId, role: current }, role) =>
  allows(own, me, userId, current, { add: [{ userId, role }], remove: [] });

const mayRemove = (own, me, { userId, role }) =>
  allows(own, me, userId, role, { add: [], remove: [userId] });

const namesOf = (ids, nameOf) => {
  const names = ids.slice(0, NAMED).map(nameOf);
  const rest = ids.length - names.length;
  if (rest > 0) {
    return t('chat.groups.names.more', {
      names: formatList(names),
      count: rest,
    });
  }
  if (names.length < 2) return names.join('');
  if (names.length === 2) {
    return t('chat.groups.names.two', { first: names[0], second: names[1] });
  }
  return t('chat.groups.names.many', {
    names: formatList(names.slice(0, -1)),
    last: names.at(-1),
  });
};

const noteBy = (key, author, { nameOf, me }, params) => {
  if (author === me) return t(`${key}.byYou`, params);
  return t(key, { who: nameOf(author), ...params });
};

const noteTo = (key, author, ids, reader) => {
  const { nameOf, me } = reader;
  const others = ids.filter((userId) => userId !== me);
  const parts = [];
  if (others.length < ids.length) {
    parts.push(t(`${key}.toYou`, { who: nameOf(author) }));
  }
  if (others.length > 0) {
    const names = namesOf(others, nameOf);
    parts.push(noteBy(key, author, reader, { names }));
  }
  return parts;
};

const membersNote = ({ author, add, remove }, reader) => {
  const parts = [];
  const own = add.find((item) => item.userId === author);
  if (own) {
    const isFounder = own.role === 'owner';
    const change = isFounder ? 'created' : `became.${own.role}`;
    parts.push(noteBy(`chat.groups.note.${change}`, author, reader));
  }
  for (const role of ROLES) {
    const isAdded = (item) => item.role === role && item.userId !== author;
    const ids = add.filter(isAdded).map((item) => item.userId);
    parts.push(...noteTo(`chat.groups.added.${role}`, author, ids, reader));
  }
  const removed = remove.filter((userId) => userId !== author);
  parts.push(...noteTo('chat.groups.note.removed', author, removed, reader));
  if (removed.length < remove.length) {
    parts.push(noteBy('chat.groups.note.left', author, reader));
  }
  return parts.join(' · ');
};

const aboutNote = ({ author, name }, reader) => {
  if (!name) return noteBy('chat.groups.note.details', author, reader);
  return noteBy('chat.groups.note.named', author, reader, { name });
};

const isEarly = (record) => record.code === BEFORE_JOINING;

const timelineNote = (record, reader) => {
  if (isEarly(record)) return t(EARLY);
  if (record.kind !== 'note') return '';
  const isMembers = record.type === 'members';
  const text = isMembers
    ? membersNote(record, reader)
    : aboutNote(record, reader);
  const status = STATUS_NOTES[record.status];
  return `${text}${status ? t(status) : ''}`;
};

const choiceOf = (name, [value, label, text], chosen) => {
  const input = element('input');
  input.type = 'radio';
  input.name = name;
  input.value = value;
  input.checked = value === chosen;
  const choice = element('label', 'group-mode');
  choice.append(
    input,
    element('strong', '', t(label)),
    element('span', '', t(text)),
  );
  return choice;
};

const choicesOf = (legend, name, items, chosen) => {
  const box = element('fieldset', 'group-modes');
  box.append(element('legend', '', legend));
  box.append(...items.map((item) => choiceOf(name, item, chosen)));
  return box;
};

const modeFields = (entry, isFeed) => {
  const question = t('chat.groups.readable.ask');
  const readable = choicesOf(question, 'readable', READABLE, 'yes');
  const entering = choicesOf(t('chat.groups.entry.ask'), 'entry', ENTRY, entry);
  const [, no] = readable.querySelectorAll('input');
  const [invited, everybody] = entering.querySelectorAll('input');
  no.disabled = isFeed;
  const reason = element('p', '', t(isFeed ? FEED_NOTE : OPEN_NOTE));
  const fields = element('div', 'group-modes');
  fields.append(readable, entering, reason, element('p', '', t(FIXED_NOTE)));
  const update = () => {
    if (no.checked) invited.checked = true;
    everybody.disabled = no.checked;
    reason.hidden = !no.checked && !isFeed;
  };
  fields.addEventListener('change', update);
  update();
  return fields;
};

const detailsOf = (about) => {
  const { name = '', description = '' } = about ?? {};
  return description ? `${name}: ${description}` : name;
};

const modeOfAnswers = (form) => {
  const { readable, entry } = form.elements;
  if (entry.value === 'everybody') return 'open';
  return readable.value === 'yes' ? 'ordinary' : 'closed';
};

const submitButton = (className, label, value) => {
  const node = element('button', `link-btn ${className}`, label);
  node.type = 'submit';
  node.value = value;
  return node;
};

const askGroup = ({ title, action, about = null, kind = 'group' }) => {
  const name = element('input');
  name.required = true;
  name.pattern = '.*\\S.*';
  name.maxLength = NAME_LENGTH;
  name.value = about?.name ?? '';
  const description = element('textarea');
  description.maxLength = MESSAGE_LENGTH;
  description.rows = 3;
  description.value = about?.description ?? '';
  const picture = element('input');
  picture.type = 'file';
  picture.accept = 'image/*';
  const pictureLabel = about?.picture
    ? t('chat.groups.picture.new')
    : t('chat.groups.picture');
  const pictureField = labeled(
    picture,
    t('chat.groups.picture.optional', { label: pictureLabel }),
  );
  const body = element('div', 'confirm-body');
  body.append(
    labeled(name, t('chat.groups.name')),
    labeled(description, t('chat.groups.description')),
    pictureField,
  );
  if (!about) body.append(modeFields(ENTRIES[kind], kind === 'feed'));
  const cancel = submitButton(
    'confirm-cancel',
    t('chat.groups.cancel'),
    'cancel',
  );
  cancel.formNoValidate = true;
  const actions = element('div', 'confirm-actions');
  actions.append(cancel, submitButton('confirm-action', action, 'confirm'));
  const form = element('form');
  form.method = 'dialog';
  form.append(element('h2', 'confirm-title', title), body, actions);
  const dialog = element('dialog', 'confirm group-dialog');
  dialog.setAttribute('aria-label', title);
  dialog.append(form);
  const host = element('div');
  host.append(dialog);
  const lifetime = new AbortController();
  const { promise, resolve } = Promise.withResolvers();
  const finish = () => {
    lifetime.abort();
    host.remove();
    if (dialog.returnValue !== 'confirm') return void resolve(null);
    resolve({
      name: name.value.trim(),
      description: description.value.trim(),
      file: picture.files[0] ?? null,
      mode: about ? '' : modeOfAnswers(form),
    });
  };
  dialog.addEventListener('close', finish, { once: true });
  showHosted(host, dialog, lifetime.signal);
  name.focus();
  return promise;
};

class ChatGroups {
  #view = null;
  #following = new Set();
  #accepted = new Map();
  #acceptedScope = '';
  #blockedScope = '';
  #contactsScope = '';
  #decided = new Set();
  #dropping = new Set();
  #handled = new Set();
  #retried = new Set();

  constructor(app) {
    this.app = app;
    const { personal } = app;
    personal.subscribe(ACCEPTED, (items) => {
      const pairs = items.map((item) => [item.key, item.since]);
      this.#accepted = new Map(pairs);
      this.#acceptedScope = personal.scope();
      this.settle();
      app.personalChanged();
    });
    personal.subscribe(BLOCKED, () => {
      this.#blockedScope = personal.scope();
      this.settle();
    });
    personal.subscribe(CONTACTS, () => {
      this.#contactsScope = personal.scope();
      this.settle();
    });
    personal.subscribe(FOLLOWING, (items) => {
      this.#following = new Set(items.map((item) => item.key));
      app.scheduleRender();
    });
  }

  get #chats() {
    return this.app.api.chat;
  }

  summaryOf(chat) {
    return this.app.summaries.get(chat) ?? null;
  }

  priorOf(chat) {
    return this.summaryOf(chat)?.prior ?? '';
  }

  roleOf(chat) {
    return this.summaryOf(chat)?.role ?? null;
  }

  writersOf(chat) {
    return this.summaryOf(chat)?.writers ?? 'all';
  }

  shownOf(chat) {
    if (!isListed(chat)) return '';
    return shownAs({ scope: chat, writers: this.writersOf(chat) });
  }

  isFollowing(chat) {
    return this.#following.has(chat);
  }

  isOnlyFollowed(chat) {
    return this.isFollowing(chat) && !this.roleOf(chat);
  }

  follow(chat, name) {
    const fields = { name, at: Date.now() };
    const action = { type: 'put', key: chat, fields };
    if (this.app.personal.write(FOLLOWING, action)) return;
    this.app.showNotification(t('chat.groups.followFailed'), 'warning');
  }

  unfollow(chat) {
    const action = { type: 'remove', key: chat };
    if (this.app.personal.write(FOLLOWING, action)) return;
    this.app.showNotification(t('chat.groups.unfollowFailed'), 'warning');
  }

  isShown(chat) {
    const summary = this.summaryOf(chat);
    if (!isListed(chat) || this.isConcealed(chat)) return false;
    if (isRostered(chat)) return summary !== null;
    return this.isFollowing(chat) || Boolean(summary?.role);
  }

  #isLoaded() {
    const { app } = this;
    const scope = app.personal.scope();
    const isPersonal = app.canUsePersonal() && app.contactsLoaded();
    const isAccepted = this.#acceptedScope === scope;
    const isListed = this.#contactsScope === scope;
    return isPersonal && isAccepted && isListed && this.#blockedScope === scope;
  }

  #isContact(peer) {
    const { app } = this;
    const pair = pairFor(app.userId, peer);
    if (app.directList.get(pair)?.state === 'open') return true;
    return app.personal.lookup(CONTACTS, peer)?.on === true;
  }

  isRequest(chat) {
    const summary = isRostered(chat) ? this.summaryOf(chat) : null;
    const by = summary?.by ?? '';
    const isAdded = by !== '' && by !== this.app.userId;
    if (!isAdded || summary.role === null) return false;
    return this.#accepted.get(chat) !== summary.since;
  }

  isConcealed(chat) {
    if (!this.isRequest(chat)) return false;
    return !this.#isLoaded() || isBlocked(this.summaryOf(chat).by);
  }

  mayDescribe(chat) {
    const isLeader = LEADERS.includes(this.roleOf(chat));
    return isLeader && !this.isRequest(chat);
  }

  mayModerate(chat) {
    const isLeader = LEADERS.includes(this.roleOf(chat));
    const isModerated = modeOf(chat) !== 'closed';
    return isModerated && isLeader && !this.isRequest(chat);
  }

  stateOf(chat) {
    if (this.isRequest(chat)) return 'invited';
    const summary = isRostered(chat) ? this.summaryOf(chat) : null;
    if (summary?.role === 'reader') return 'reader';
    const isRemoved = summary?.role === null && summary.head.seq > 0;
    return isRemoved ? 'removed' : '';
  }

  detailOf(chat) {
    if (!this.isRequest(chat)) return '';
    const { by, addedAt = 0 } = this.summaryOf(chat);
    const name = this.app.personName(by);
    return addedAt > 0
      ? t('chat.groups.addedByOn', { name, date: dateOf(addedAt) })
      : t('chat.groups.addedBy', { name });
  }

  canWrite(chat) {
    if (!isListed(chat)) return true;
    if (this.isRequest(chat)) return false;
    const role = this.roleOf(chat);
    if (this.writersOf(chat) === 'leaders') return LEADERS.includes(role);
    return !isRostered(chat) || WRITERS.includes(role);
  }

  canCall(chat, isLive) {
    const state = isRostered(chat) ? this.stateOf(chat) : '';
    return state === '' || (state === 'reader' && isLive);
  }

  nameOf(chat) {
    const name = this.summaryOf(chat)?.about?.name;
    if (name) return name;
    if (isClosed(chat)) return t('chat.groups.closed');
    return t(UNNAMED[this.shownOf(chat)]);
  }

  descriptionOf(chat) {
    if (this.isRequest(chat)) return '';
    return this.summaryOf(chat)?.about?.description ?? '';
  }

  pictureOf(chat) {
    const about = this.summaryOf(chat)?.about;
    const picture = about?.picture;
    if (!picture || this.isRequest(chat)) return '';
    const { blob, name, mime, size } = picture;
    return fileUrlOf(blob, name, chat, mime, size, about.op ?? '');
  }

  #groups() {
    return [...this.app.summaries.keys()].filter(isRostered);
  }

  listed() {
    const chats = new Set([...this.app.summaries.keys(), ...this.#following]);
    return [...chats].filter((chat) => this.isShown(chat));
  }

  rows() {
    const { app } = this;
    const lists = { chat: [], group: [], feed: [] };
    for (const chat of this.listed()) {
      if (app.isHiddenChat(chat)) continue;
      const kind = this.shownOf(chat);
      const name = this.nameOf(chat);
      const time = dayOf(app.lastTime(chat));
      const row = app.navRow(chat, chat, kind, name, time);
      const image = this.pictureOf(chat);
      const icon = ICONS[kind];
      const shown = { ...row, icon, image };
      const request = t('shell.contact.request');
      const quiet = { unread: 0, mentions: 0, replies: 0, time: request };
      lists[kind].push(this.isRequest(chat) ? { ...shown, ...quiet } : shown);
    }
    const byLast = (a, b) => app.lastTime(b.chat) - app.lastTime(a.chat);
    for (const list of Object.values(lists)) list.sort(byLast);
    return lists;
  }

  entries() {
    const { app } = this;
    return this.listed().map((chat) => {
      const kind = this.shownOf(chat);
      return {
        id: chat,
        kind,
        icon: ICONS[kind],
        label: this.nameOf(chat),
        unread: app.unreadOf(chat),
        time: app.lastTime(chat),
        hidden: app.isHiddenChat(chat),
        locked: !this.canWrite(chat),
      };
    });
  }

  act(chat, action) {
    ACTIONS[action]?.(this, chat);
  }

  accept(chat) {
    const since = this.summaryOf(chat)?.since ?? 0;
    if (since === 0 || !this.#write(chat, since)) {
      return void this.app.showNotification(
        t('chat.groups.acceptFailed'),
        'warning',
      );
    }
    this.app.countUnread();
    this.app.render();
  }

  #write(chat, since) {
    const action = { type: 'put', key: chat, fields: { since } };
    if (!this.app.personal.write(ACCEPTED, action)) return false;
    this.#accepted.set(chat, since);
    return true;
  }

  settle() {
    this.#consent();
    this.#dropLeft();
  }

  #consent() {
    if (!this.#isLoaded()) return;
    for (const chat of this.#groups()) {
      const { by, since, waiting } = this.summaryOf(chat);
      const key = `${chat}/${since}`;
      if (!this.isRequest(chat) || this.#decided.has(key)) continue;
      this.#decided.add(key);
      if (!waiting && this.#isContact(by) && !isBlocked(by)) {
        this.#write(chat, since);
      }
    }
  }

  #leavingKey() {
    return `${LEAVING}:${this.app.userId}`;
  }

  #leaving() {
    const list = readJson(globalThis.localStorage, this.#leavingKey());
    return Array.isArray(list) ? list.filter(isRostered) : [];
  }

  #markLeaving(chat, isLeaving) {
    const others = this.#leaving().filter((item) => item !== chat);
    const list = isLeaving ? others.concat(chat) : others;
    writeJson(globalThis.localStorage, this.#leavingKey(), list);
  }

  #dropLeft() {
    if (!this.app.userId) return;
    for (const chat of this.#leaving()) {
      const summary = this.summaryOf(chat);
      const isLeft = summary?.role === null && summary.head.seq > 0;
      if (!isLeft || this.#dropping.has(chat)) continue;
      this.#dropping.add(chat);
      this.#drop(chat)
        .catch((error) => this.app.report(error))
        .finally(() => this.#dropping.delete(chat));
    }
  }

  #fail(error, text) {
    this.app.logger.log('Group:', error.message);
    this.app.showNotification(text, 'warning');
  }

  async #photoOf(file) {
    if (!file) return null;
    try {
      return await avatarOf(file);
    } catch (error) {
      this.app.showNotification(error.message, 'warning');
      return false;
    }
  }

  async create(kind = 'chat') {
    const title = t(TITLES[kind]);
    const values = await askGroup({
      title,
      action: t('chat.groups.create'),
      kind,
    });
    const me = this.app.userId;
    if (!values || !me) return '';
    const photo = await this.#photoOf(values.file);
    if (photo === false) return '';
    const { mode } = values;
    const writers = WRITERS_OF[kind];
    const founding = this.#chats.found({ mode, writers });
    const chat = await founding.then(
      (founded) => founded.chat,
      (error) => void this.#fail(error, t(`chat.groups.createFailed.${kind}`)),
    );
    if (!chat) return '';
    if (mode === 'open') this.follow(chat, values.name);
    this.app.selectChat(chat);
    if (isRostered(chat)) this.app.showPanel('members');
    const word = shownAs({ scope: chat, writers });
    await this.#sendAbout(chat, values, photo, null, '').catch((error) =>
      this.#fail(error, t(`chat.groups.nameFailed.${word}`)),
    );
    return chat;
  }

  async editAbout(chat) {
    const about = this.summaryOf(chat)?.about ?? { name: '' };
    const prior = this.priorOf(chat);
    const title = t('chat.groups.details', {
      kind: t(UNNAMED[this.shownOf(chat)]),
    });
    const values = await askGroup({
      title,
      action: t('chat.groups.save'),
      about,
    });
    if (!values) return;
    const photo = await this.#photoOf(values.file);
    if (photo === false) return;
    const picture = about.picture ?? null;
    const kept = photo ? null : picture;
    await this.#sendAbout(chat, values, photo, kept, prior).catch((error) =>
      this.#fail(error, t('chat.groups.detailsFailed')),
    );
  }

  async describe(chat, description, prior) {
    const about = this.summaryOf(chat)?.about ?? { name: this.nameOf(chat) };
    const { name, picture = null } = about;
    const values = { name, description };
    await this.#sendAbout(chat, values, null, picture, prior).catch((error) =>
      this.#fail(error, t('chat.groups.descriptionFailed')),
    );
  }

  async #sendAbout(chat, { name, description }, photo, kept, target) {
    const body = { name };
    if (description) body.description = description;
    if (kept) body.picture = kept;
    const args = { chat, type: 'about', target, body };
    if (photo) {
      const meta = { chat, name: PHOTO_NAME, mime: PHOTO_MIME };
      const held = await holdFile(this.app.metacom, photo, meta);
      args.files = [{ ...held, width: PHOTO_SIDE, height: PHOTO_SIDE }];
    }
    await this.#chats.send(args);
  }

  async #change(chat, add, remove, failure) {
    try {
      await this.#chats.send({ chat, type: 'members', body: { add, remove } });
      return true;
    } catch (error) {
      this.#fail(error, failure);
      this.#repaint(chat);
      return false;
    }
  }

  add(chat, userId, role) {
    const known = this.#view?.items.find((item) => item.userId === userId);
    if (known?.role === role) {
      this.app.showNotification(t('chat.groups.already'), 'warning');
      return Promise.resolve(false);
    }
    const add = [{ userId, role }];
    return this.#change(chat, add, [], t('chat.groups.addFailed'));
  }

  setRole(chat, userId, role) {
    const add = [{ userId, role }];
    return this.#change(chat, add, [], t('chat.groups.roleFailed'));
  }

  async remove(chat, { userId }, name) {
    const isSure = await askConfirm({
      title: t('chat.groups.removeAsk', { name }),
      lines: [t('chat.groups.removeNote')],
      action: t('chat.groups.remove'),
    });
    if (!isSure) return;
    await this.#change(chat, [], [userId], t('chat.groups.removeFailed'));
  }

  #isLastOwner(chat) {
    const view = this.#view;
    const me = this.app.userId;
    const isListed = view?.chat === chat && view.next === null;
    if (this.roleOf(chat) !== 'owner' || !isListed) return false;
    const isOther = (item) => item.role === 'owner' && item.userId !== me;
    return !view.items.some(isOther);
  }

  async leave(chat) {
    if (this.#isLastOwner(chat)) {
      return void this.app.showNotification(
        t('chat.groups.lastOwner'),
        'warning',
      );
    }
    const isRequest = this.isRequest(chat);
    const lines = isRequest
      ? [t('chat.groups.leaveRequest')]
      : [t('chat.groups.leaveStay')];
    const title = t('chat.groups.leaveAsk');
    const isSure = await askConfirm({
      title,
      lines,
      action: t('chat.groups.leave'),
    });
    const me = this.app.userId;
    if (!isSure || !me) return;
    const failure = t('chat.groups.leaveFailed');
    const isSent = await this.#change(chat, [], [me], failure);
    if (isSent && isRequest) this.#markLeaving(chat, true);
  }

  async forget(chat) {
    const isSure = await askConfirm({
      title: t('chat.groups.deleteAsk'),
      lines: [t('chat.groups.deleteNote')],
      action: t('chat.groups.delete'),
    });
    if (!isSure) return;
    await this.#drop(chat).catch((error) =>
      this.#fail(error, t('chat.groups.deleteFailed')),
    );
  }

  async #drop(chat) {
    await this.#chats.forget({ chat });
    this.#markLeaving(chat, false);
    const { app } = this;
    app.summaries.delete(chat);
    app.unread.delete(chat);
    if (app.chat === chat) app.selectChat(app.homeChat());
    else app.render();
  }

  changed({ chat, pending }) {
    if (!isListed(chat)) return;
    for (const item of pending) this.#refused(chat, item);
  }

  loaded(opened) {
    if (!isListed(opened.scope)) return;
    for (const id of opened.keys('note')) {
      const item = opened.itemOf(id);
      if (item) this.#refused(opened.scope, item);
    }
  }

  #refused(chat, item) {
    const { opId } = item;
    const isChange = NOTE_TYPES.includes(item.type);
    if (item.status !== 'failed' || !isChange) return;
    if (this.#handled.has(opId)) return;
    this.#handled.add(opId);
    if (item.type === 'about' && item.code === 'entry/prior') {
      this.app.showNotification(this.#conflictOf(chat, item.body), 'warning');
      return;
    }
    const isRetry = item.code === 'entry/prior' && !this.#retried.has(opId);
    if (isRetry) this.#retried.add(opId);
    else this.app.showNotification(refusalOf(item), 'warning');
    if (!isRetry && item.type === 'members') this.#markLeaving(chat, false);
    const chats = this.#chats;
    const settled = isRetry
      ? chats.retry({ chat, opId })
      : chats.cancel({ chat, opId });
    settled
      .catch((error) => this.app.report(error))
      .finally(() => {
        this.#handled.delete(opId);
        if (!isRetry) this.#retried.delete(opId);
      });
    this.#repaint(chat);
  }

  #conflictOf(chat, own) {
    const theirs = this.summaryOf(chat)?.about ?? null;
    const author = this.app.loadedWindow(chat)?.get(theirs?.op)?.author;
    const key = `chat.groups.conflict.${this.shownOf(chat)}`;
    const details = { theirs: detailsOf(theirs), own: detailsOf(own) };
    if (author === this.app.userId) return t(`${key}.byYou`, details);
    const who = author ? this.app.personName(author) : t('chat.groups.leader');
    return t(key, { who, ...details });
  }

  reset() {
    this.#view = null;
  }

  paint(host, chat, contacts) {
    const isOpen = this.#view?.chat === chat && this.#view.host === host;
    if (!isOpen) this.#open(host, chat);
    const view = this.#view;
    const newest = this.#newest(chat);
    if (newest > view.seen) {
      view.seen = newest;
      this.#load(false);
    }
    this.#paintAbout(view);
    this.#paintControls(view);
    this.#paintContacts(view, contacts);
    this.#paintMembers(view);
  }

  #newest(chat) {
    const opened = this.app.loadedWindow(chat);
    let newest = 0;
    for (const id of opened?.keys('note') ?? []) {
      const record = opened.get(id);
      if (record.type === 'members') newest = Math.max(newest, record.seq);
    }
    return newest;
  }

  #open(host, chat) {
    const parts = this.#build(chat);
    host.replaceChildren(parts.root);
    this.#view = {
      chat,
      host,
      parts,
      items: [],
      next: null,
      loading: false,
      error: '',
      request: 0,
      seen: this.#newest(chat),
      version: 0,
      painted: -1,
      own: undefined,
      contacts: '',
    };
    this.#load(false);
  }

  #repaint(chat) {
    const view = this.#view;
    if (view?.chat !== chat) return;
    view.version += 1;
    this.#paintMembers(view);
  }

  #build(chat) {
    const picture = element('span', 'group-picture chat-image');
    picture.setAttribute('aria-hidden', 'true');
    const name = element('strong', 'group-name');
    const description = element('p', 'group-description');
    const text = element('div', 'group-text');
    text.append(name, description);
    const edit = button(t('chat.groups.edit'), () => this.editAbout(chat));
    edit.setAttribute('aria-label', t('chat.groups.edit.aria'));
    const about = element('div', 'group-about');
    about.append(picture, text, edit);
    const role = element('p', 'group-role');
    const places = element('p', 'group-role');
    places.setAttribute('role', 'status');
    const adding = this.#addForm(chat);
    const list = element('ul', 'group-members');
    list.setAttribute('aria-label', t('chat.groups.members'));
    const status = element('p', 'group-status');
    status.setAttribute('role', 'status');
    const more = button(t('chat.groups.moreMembers'), () => this.#load(true));
    const leave = button(t('chat.groups.leaveGroup'), () => this.leave(chat));
    const forget = button(t('chat.groups.deleteDevice'), () =>
      this.forget(chat),
    );
    const root = element('div', 'group-view');
    root.append(about, role, places, adding.form, list, status, more);
    root.append(leave, forget);
    return {
      root,
      picture,
      name,
      description,
      edit,
      role,
      places,
      adding,
      list,
      status,
      more,
      leave,
      forget,
    };
  }

  #addForm(chat) {
    const contact = element('select');
    const person = element('input');
    person.autocomplete = 'off';
    person.spellcheck = false;
    person.placeholder = t('chat.groups.idHint');
    const role = element('select');
    const submit = element('button', 'link-btn', t('chat.groups.add'));
    submit.type = 'submit';
    const form = element('form', 'group-add');
    form.append(
      labeled(contact, t('chat.groups.addContact')),
      labeled(person, t('chat.groups.addPerson')),
      labeled(role, t('chat.groups.role')),
      submit,
    );
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const typed = person.value.trim().toLowerCase();
      const userId = typed || contact.value;
      if (!isUserId(userId)) {
        return void this.app.showNotification(
          t('chat.groups.needPerson'),
          'warning',
        );
      }
      person.value = '';
      contact.value = '';
      this.add(chat, userId, role.value);
    });
    return { form, contact, role, roles: '' };
  }

  #paintAbout({ chat, parts }) {
    const name = this.nameOf(chat);
    const description = this.descriptionOf(chat);
    parts.name.textContent = name;
    parts.description.textContent = description;
    parts.description.hidden = description === '';
    const { picture } = parts;
    picture.style.background = colorOf(chat);
    if (!showPhoto(picture, this.pictureOf(chat))) {
      picture.textContent = initialsOf(name);
    }
  }

  #acting(chat) {
    return this.isRequest(chat) ? null : this.roleOf(chat);
  }

  #paintControls(view) {
    const { chat, parts } = view;
    const own = this.#acting(chat);
    const me = this.app.userId;
    const isRemoved = this.stateOf(chat) === 'removed';
    const owned = OWN_ROLES[own] ? t(OWN_ROLES[own]) : '';
    parts.role.textContent = isRemoved ? t(REMOVED) : owned;
    parts.edit.hidden = !LEADERS.includes(own);
    const roles = ROLES.filter((role) => mayAdd(own, me, role));
    const count = this.summaryOf(chat)?.members ?? 0;
    const places = placesText(chat, count);
    parts.places.textContent = places;
    parts.places.hidden = places === '';
    const { adding } = parts;
    adding.form.hidden = roles.length === 0 || places === t(FULL);
    const key = roles.join();
    if (adding.roles !== key) {
      adding.roles = key;
      const options = roles.map((role) => optionOf(role, t(ROLE_LABELS[role])));
      adding.role.replaceChildren(...options);
      if (roles.includes('member')) adding.role.value = 'member';
    }
    parts.leave.hidden = this.roleOf(chat) === null;
    parts.forget.hidden = !isRemoved;
    if (view.own === own) return;
    view.own = own;
    view.version += 1;
  }

  #paintContacts(view, contacts) {
    const key = contacts.map(({ peer, nick }) => `${peer}:${nick}`).join();
    if (view.contacts === key) return;
    view.contacts = key;
    const select = view.parts.adding.contact;
    const chosen = select.value;
    const options = contacts.map(({ peer }) =>
      optionOf(peer, this.app.personName(peer)),
    );
    select.replaceChildren(
      optionOf('', t('chat.groups.chooseContact')),
      ...options,
    );
    select.value = contacts.some(({ peer }) => peer === chosen) ? chosen : '';
  }

  #paintMembers(view) {
    if (view.painted === view.version) return;
    view.painted = view.version;
    const { parts } = view;
    const rows = view.items.map((member) => this.#memberRow(view, member));
    parts.list.replaceChildren(...rows);
    const isWaiting = view.loading && view.items.length === 0;
    parts.status.textContent = isWaiting
      ? t('chat.groups.loadingMembers')
      : view.error;
    parts.status.hidden = parts.status.textContent === '';
    parts.more.hidden = view.next === null;
    parts.more.disabled = view.loading;
  }

  #memberRow({ chat }, member) {
    const own = this.#acting(chat);
    const me = this.app.userId;
    const name = this.app.personName(member.userId);
    const row = element('li', 'group-member');
    row.append(element('span', 'group-member-name', name));
    const isChangeable = (role) =>
      role === member.role || maySet(own, me, member, role);
    const roles = ROLES.filter(isChangeable);
    if (roles.length > 1) {
      const select = element('select');
      const label =
        member.userId === me
          ? t('chat.groups.roleOf.you')
          : t('chat.groups.roleOf', { name });
      select.setAttribute('aria-label', label);
      select.append(
        ...roles.map((role) => optionOf(role, t(ROLE_LABELS[role]))),
      );
      select.value = member.role;
      select.addEventListener('change', () => {
        this.setRole(chat, member.userId, select.value);
      });
      row.append(select);
    } else {
      const label = t(ROLE_LABELS[member.role]);
      row.append(element('span', 'group-member-role', label));
    }
    if (member.userId !== me && mayRemove(own, me, member)) {
      const remove = button(t('chat.groups.remove'), () =>
        this.remove(chat, member, name),
      );
      remove.setAttribute('aria-label', t('chat.groups.removeAria', { name }));
      row.append(remove);
    }
    return row;
  }

  async #load(isMore) {
    const view = this.#view;
    const after = isMore ? view.next : null;
    if (isMore && (after === null || view.loading)) return;
    view.request += 1;
    const { request, chat } = view;
    view.loading = true;
    this.#repaint(chat);
    const args = after === null ? { chat } : { chat, after };
    try {
      const page = await this.#chats.members(args);
      if (request !== view.request) return;
      view.items = after === null ? page.items : view.items.concat(page.items);
      view.next = page.next;
      view.error = '';
    } catch (error) {
      if (request !== view.request) return;
      this.app.logger.log('Group members:', error.message);
      view.error = t('chat.groups.membersFailed');
    } finally {
      if (request === view.request) {
        view.loading = false;
        this.#repaint(chat);
      }
    }
  }
}

export { ChatGroups, isClosed, modeText, timelineNote, isEarly };
