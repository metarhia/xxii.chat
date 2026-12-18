import { fail } from './canonical.js';
import { chatOf, isChat, shownAs } from './chat-entry.js';
import { isRandomId } from './ids.js';

const CATALOGUE_PAGE = 64;
const CARD_READS = 4;
const SHOWN = ['chat', 'feed'];

const isOpenChat = (chat) => {
  if (!isChat(chat)) return false;
  const { kind, mode } = chatOf(chat);
  return kind === 'chat' && mode === 'open';
};

const isCard = (card) =>
  isOpenChat(card?.chat) &&
  SHOWN.includes(card.shown) &&
  (card.about === null || isRandomId(card.about));

const writersOf = (shown) => (shown === 'feed' ? 'leaders' : 'all');

// Open chats the node shows and those the account follows. Following is
// the personal collection `subscriptions`; the node keeps no followers
const createChatFollowing = (options) => {
  const { session, call, isOnline, quietly, askOnce } = options;
  const { fetchFound, learnGroup, learnAndFollow, isWatched } = options;
  const { readGroup, readHead, groupSummary } = options;
  const { following = null } = options;

  // The roster after the device's newest, with the newest `about` of an
  // owner or admin; the node then tells this session the chat's heads
  const readRoster = async (current, chat) => {
    const { roster } = await readGroup(chat);
    const args = { chat, after: roster };
    const reply = await fetchFound(current, chat, 'roster', args);
    await learnGroup(current, chat, reply.entries);
    return reply;
  };

  const readAbout = async (current, chat, op) => {
    const head = await readHead(current, chat);
    if (op === null || head.about?.op === op) return;
    const reply = await fetchFound(current, chat, 'find', { chat, ops: [op] });
    await learnGroup(current, chat, reply.entries);
  };

  // A card names the chat by what the device verified; until the founding
  // is read, the writers follow the node's `shown`
  const cardOf = async (current, card) => {
    const { chat } = card;
    await quietly(readRoster(current, chat));
    await quietly(readAbout(current, chat, card.about));
    const head = await readHead(current, chat);
    const { about } = await groupSummary(current, head);
    const group = await readGroup(chat);
    const isKnown = group.writers !== '';
    const writers = isKnown ? group.writers : writersOf(card.shown);
    const shown = shownAs({ scope: chat, writers });
    return { chat, shown, writers, about };
  };

  // Four cards at a time, so that a page does not crowd the connection;
  // with the `about` in the roster's first page a card mostly costs one
  // node call, two when the node names a newer `about`
  const cardsOf = async (current, cards) => {
    const items = [];
    for (let i = 0; i < cards.length; i += CARD_READS) {
      const part = cards.slice(i, i + CARD_READS);
      const read = part.map((card) => cardOf(current, card));
      const done = await Promise.all(read);
      items.push(...done);
    }
    return items;
  };

  const catalogue = async (args) => {
    const current = session();
    const { after = '', limit = CATALOGUE_PAGE } = args ?? {};
    const isAfter = after === '' || isOpenChat(after);
    const isLimit = Number.isSafeInteger(limit) && limit > 0;
    if (!isAfter || !isLimit || limit > CATALOGUE_PAGE) fail('chat/invalid');
    const reply = await call(current, 'catalogue', { after, limit });
    const cards = reply.chats.filter(isCard);
    const items = await cardsOf(current, cards);
    return { items, next: reply.next ?? null };
  };

  const list = async (args) => {
    const current = session();
    const { chat, shown } = args ?? {};
    if (!isOpenChat(chat) || typeof shown !== 'boolean') fail('chat/invalid');
    await call(current, 'list', { chat, shown });
    return true;
  };

  const isFollowed = async (chat) => {
    if (following === null) return true;
    const isListed = await quietly(following.has(chat));
    return isListed === true;
  };

  // An open chat is loaded while it is followed, led or open in a tab
  const isKept = async (current, chat, head) => {
    if (!isOpenChat(chat) || head.role !== null) return true;
    return isWatched(current, chat) || isFollowed(chat);
  };

  const followOne = async (current, chat) => {
    if (!isOpenChat(chat) || !isOnline() || current.closed) return;
    const ask = () => readRoster(current, chat);
    const reply = await askOnce(current, `followed ${chat}`, ask);
    if (reply === null) return;
    await learnAndFollow(current, { chat, head: reply.head, read: null });
  };

  // Every followed chat is read once per subscription: the cost grows with
  // the followed chats, a page of the collection at a time
  const followAll = async (current) => {
    if (following === null) return;
    let after;
    do {
      const page = await following.page(after);
      for (const chat of page.chats) await quietly(followOne(current, chat));
      after = page.next ?? undefined;
    } while (after !== undefined && !current.closed && isOnline());
  };

  const followed = async (current, chats) => {
    if (chats === undefined) {
      await followAll(current);
      return;
    }
    for (const chat of chats) await quietly(followOne(current, chat));
  };

  return { catalogue, list, isKept, followed };
};

export { createChatFollowing };
