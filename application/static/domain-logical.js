import {
  emptyBook,
  observe,
  verify,
  needsVerification,
} from './contact-identity.js';
import { fingerprintRows, isEventId } from './ids.js';
import { askConfirm } from './confirm-dialog.js';
import { preferenceEntries, preferencesFor } from './preferences.js';

const BOOK_KEY = 'xxii:contact-trust:';
const OPEN = ['open', 'incoming', 'requested'];

const readBook = (owner) => {
  const book = emptyBook();
  for (const [peer, text] of preferenceEntries(
    preferencesFor(owner),
    BOOK_KEY,
  )) {
    try {
      const entry = JSON.parse(text);
      if (entry && Array.isArray(entry.devices)) book.users[peer] = entry;
    } catch {
      continue;
    }
  }
  return book;
};

const saveBook = (owner, book, before) => {
  const storage = preferencesFor(owner);
  for (const [peer, entry] of Object.entries(book.users)) {
    if (entry === before.users[peer]) continue;
    try {
      storage.setItem(BOOK_KEY + peer, JSON.stringify(entry));
    } catch {
      return;
    }
  }
};

const conversationsOf = (view) => {
  const found = new Map();
  for (const item of view?.conversations ?? []) {
    found.set(item.conversation, item);
  }
  return found;
};

const requestStateOf = (item) => {
  if (item?.state === 'incoming') return 'incoming';
  if (item?.state === 'open' && item.foreign && !item.sent && !item.pending) {
    return 'unconfirmed';
  }
  return item?.state === 'requested' ? 'outgoing' : '';
};

const DAMAGES = ['account/fork', 'account/back'];

const noteEvents = (app, events) => {
  let book = app.contactBook;
  const notices = [];
  for (const event of events) {
    const result = observe(book, event);
    book = result.book;
    if (result.notice !== null) notices.push(result.notice);
  }
  if (book === app.contactBook) return notices;
  saveBook(app.userId, book, app.contactBook);
  app.contactBook = book;
  return notices;
};

const continuityOf = async (app, { userId, scope }) => {
  const args = { userId, head: '', seq: 0, scope };
  try {
    const { head } = await app.api.accounts.state(args);
    return { head, continuity: 'same' };
  } catch (error) {
    if (DAMAGES.includes(error.code)) return { head: '', continuity: 'fork' };
    return null;
  }
};

const noteLinks = async (app, links) => {
  const owner = app.userId;
  const events = [];
  for (const link of links) {
    const { principal } = link;
    if (!link.connected || principal === null) continue;
    const { userId, deviceId, kind } = principal;
    if (userId === owner || kind !== 'full') continue;
    const found = await continuityOf(app, principal);
    if (found === null) continue;
    const nick = app.mesh.peers.get(link.remote)?.nick ?? '';
    events.push({ userId, deviceId, nick, ...found });
  }
  return app.userId === owner ? noteEvents(app, events) : [];
};

const noteDamage = (app, userId) => {
  const event = { userId, deviceId: '', head: '', continuity: 'fork' };
  return noteEvents(app, [event]);
};

const verifyContact = async (app, userId) => {
  const { userId: owner, contactBook: before } = app;
  const found = before.users[userId];
  if (!owner || !found) return;
  const head = found.changed || found.head;
  const lines = [
    'Compare with your contact under Verify account in Profile.',
    ...fingerprintRows(userId),
  ];
  if (isEventId(found.changed)) {
    lines.push(
      'Compare the device list fingerprint too.',
      ...fingerprintRows(head),
    );
  }
  const accepted = await askConfirm({
    title: 'Verify contact',
    lines,
    action: 'Fingerprints match',
  });
  if (!accepted || app.userId !== owner) return;
  const { contactBook: current } = app;
  const contact = current.users[userId];
  if (!contact || (contact.changed || contact.head) !== head) return;
  const next = verify(current, userId);
  app.contactBook = next;
  saveBook(owner, next, current);
  app.scheduleRender();
};

export {
  OPEN,
  readBook,
  BOOK_KEY,
  conversationsOf,
  requestStateOf,
  noteLinks,
  noteDamage,
  verifyContact,
  needsVerification,
};
