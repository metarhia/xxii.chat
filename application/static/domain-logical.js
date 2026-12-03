import { createDirectChat } from './direct-chat.js';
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
const LABELS = {
  pending: 'sending',
  relayed: 'sent',
  sent: 'sent',
  delivered: 'delivered',
  read: 'read',
  refused: 'not delivered',
};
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

const deliveryLabel = (state) => LABELS[state] ?? '';

const startDirectChat = (app) => {
  const { api } = app;
  const chat = createDirectChat({
    api: api.direct,
    report: (error) => app.report(error),
    changed: () => app.scheduleRender(),
  });
  app.directChat = chat;
  api.direct.on('state', (view) => app.directState(view));
  api.direct.on('changed', (event) => {
    if (event.entities.length === 0) {
      const peer = app.directList.get(event.conversation)?.peer;
      if (peer) app.refreshAuthorTrust(peer);
    }
    chat.handle(event);
  });
  api.direct
    .state()
    .then((view) => app.directState(view))
    .catch((error) => app.report(error));
  return chat;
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
  return item?.state === 'requested' ? 'outgoing' : '';
};

const noteLinks = (app, links) => {
  let book = app.contactBook;
  const notices = [];
  for (const link of links) {
    const { principal } = link;
    if (!link.connected || principal === null) continue;
    const { userId, deviceId, head, conflict, perms } = principal;
    if (userId === app.userId || !perms.includes('read-direct')) continue;
    const continuity = conflict === null ? 'extends' : 'fork';
    const nick = app.mesh.peers.get(link.remote)?.nick ?? '';
    const event = { userId, deviceId, head, continuity, nick };
    const result = observe(book, event);
    book = result.book;
    if (result.notice !== null) notices.push(result.notice);
  }
  if (book === app.contactBook) return notices;
  saveBook(app.userId, book, app.contactBook);
  app.contactBook = book;
  return notices;
};

const verifyContact = async (app, userId) => {
  const { userId: owner, contactBook: before } = app;
  const found = before.users[userId];
  if (!owner || !found) return;
  const head = found.changed || found.head;
  const lines = [
    'Compare the account fingerprint with your contact in Linked devices.',
    ...fingerprintRows(userId),
  ];
  if (isEventId(found.changed)) {
    lines.push(
      'Compare the membership fingerprint too.',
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
  deliveryLabel,
  startDirectChat,
  conversationsOf,
  requestStateOf,
  noteLinks,
  verifyContact,
  needsVerification,
};
