import { isEventId, isUserId } from './ids.js';

const MAX_CONTACTS = 1024;
const MAX_DEVICES = 64;
const CONTINUITY = ['extends', 'same', 'fork', 'unknown'];

const emptyBook = () => ({ users: {} });

const userOf = (book, userId) => book.users[userId] ?? null;

const withUser = (book, userId, next) => ({
  ...book,
  users: { ...book.users, [userId]: next },
});

const seen = (nick, head) => ({
  nick,
  head,
  state: 'new',
  devices: [],
  changed: '',
});

const addDevice = (devices, deviceId) => {
  if (deviceId === '' || devices.includes(deviceId)) return devices;
  return [...devices, deviceId].slice(-MAX_DEVICES);
};

const notice = (kind, userId, nick) => ({ kind, userId, nick });

const observe = (book, event) => {
  const { userId, deviceId, head, continuity, nick = '' } = event;
  if (!CONTINUITY.includes(continuity)) return { book, notice: null };
  const known = userOf(book, userId);
  if (known === null) {
    if (Object.keys(book.users).length >= MAX_CONTACTS) {
      return { book, notice: null };
    }
    const first = { ...seen(nick, head), devices: addDevice([], deviceId) };
    const fork = continuity === 'fork';
    if (fork) {
      first.state = 'changed';
      first.changed = head;
    }
    const alert = fork ? notice('changed', userId, nick) : null;
    return { book: withUser(book, userId, first), notice: alert };
  }
  const devices = addDevice(known.devices, deviceId);
  const named = nick === '' ? known.nick : nick;
  if (continuity === 'fork' && known.state !== 'changed') {
    const next = { ...known, devices, nick: named, state: 'changed' };
    next.changed = head;
    return {
      book: withUser(book, userId, next),
      notice: notice('changed', userId, named),
    };
  }
  const isSteady = continuity === 'extends' || continuity === 'same';
  const moved = isSteady && known.state !== 'changed' ? head : known.head;
  const changed = continuity === 'fork' ? head : known.changed;
  if (
    devices === known.devices &&
    named === known.nick &&
    moved === known.head &&
    changed === known.changed
  ) {
    return { book, notice: null };
  }
  const next = { ...known, devices, nick: named, head: moved, changed };
  return { book: withUser(book, userId, next), notice: null };
};

const verify = (book, userId) => {
  const known = userOf(book, userId);
  if (known === null) return book;
  const head = known.changed || known.head;
  const next = { ...known, state: 'verified', head, changed: '' };
  return withUser(book, userId, next);
};

const trustOf = (book, userId) => {
  const known = userOf(book, userId);
  if (known === null) return 'unknown';
  return known.state;
};

const needsVerification = (book, userId) => trustOf(book, userId) === 'changed';

const contactsOf = (book) =>
  Object.entries(book.users).map(([userId, entry]) => ({
    userId,
    nick: entry.nick,
    devices: entry.devices.length,
    state: entry.state,
  }));

const addressesOf = (book, owner) => {
  if (!isUserId(owner)) return null;
  const items = [];
  for (const [peer, entry] of Object.entries(book.users)) {
    if (
      !isUserId(peer) ||
      peer === owner ||
      !isEventId(entry?.head) ||
      !['new', 'verified'].includes(entry.state)
    ) {
      continue;
    }
    const nick = typeof entry.nick === 'string' ? entry.nick : '';
    items.push({ peer, name: nick.slice(0, 64).toWellFormed() });
  }
  return { owner, items };
};

export {
  MAX_CONTACTS,
  MAX_DEVICES,
  emptyBook,
  observe,
  verify,
  trustOf,
  needsVerification,
  contactsOf,
  addressesOf,
};
