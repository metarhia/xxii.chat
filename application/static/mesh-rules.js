import { isConversationId, peersOf } from './ids.js';

const PIN_LIMIT = 256;
const SYNC_TEXT_MAX = 524288;

const TAGGED = /^\{"s":"direct:([0-9a-f]{64}_[0-9a-f]{64})"/;

const tagOf = (text) => {
  if (typeof text !== 'string') return null;
  const found = TAGGED.exec(text.slice(0, 160));
  return found !== null && isConversationId(found[1]) ? found[1] : null;
};

const authorizeSync = ({ text, local, principal }) => {
  if (local === null || principal === null) return false;
  const conversation = tagOf(text);
  if (conversation === null) return principal.userId === local.userId;
  const { low, high } = peersOf(conversation);
  const users = [low, high];
  const isPair =
    users.includes(local.userId) && users.includes(principal.userId);
  const perms = principal.perms ?? [];
  const isServing =
    perms.includes('read-direct') || perms.includes('store-ciphertext');
  return isPair && isServing;
};

const pin = (pins, peer, principal) => {
  if (pins.has(peer)) return;
  if (pins.size >= PIN_LIMIT) pins.delete(pins.keys().next().value);
  pins.set(peer, principal.userId);
};

export { PIN_LIMIT, pin, SYNC_TEXT_MAX, tagOf, authorizeSync };
