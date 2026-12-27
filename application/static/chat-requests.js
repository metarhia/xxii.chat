import { isRostered } from './chat-entry.js';

const MAX_REQUESTS = 32;

const isMember = (head) =>
  isRostered(head.chat) && head.role !== null && !head.removed;

// R1: a group that a stranger added is not read before it is accepted.
// Of such a request the device reads only the entry that added it and the
// adder's `about`, and it shows at most `limit` of them; a group of a
// contact, one the account founded or joined, or one it accepted reads as
// any other
const createChatRequests = (options) => {
  const { acceptedOf, isContact, learnBy, storedAt, changeHead } = options;
  const { limit = MAX_REQUESTS } = options;

  const isRequest = async (current, head) => {
    const accepted = await acceptedOf(head.chat).catch(() => 0);
    if (accepted > 0 && accepted === head.since) return false;
    if (head.waiting) return true;
    const by = head.by === '' ? await learnBy(current, head) : head.by;
    if (by === current.userId) return false;
    if (by === '') return true;
    const isKnown = await isContact(by);
    const kept = await changeHead(current, head.chat, (known) => {
      if (known.since !== head.since || known.waiting || isKnown) return known;
      return { ...known, waiting: true };
    });
    return kept.since !== head.since || kept.waiting === true;
  };

  const holdOf = (head) => ({ since: head.since, about: head.about?.seq ?? 0 });

  // The adder comes from the node only when its entry is not stored here
  const isAsking = async (head) => {
    if (head.by !== '') return false;
    const entry = await storedAt(head.chat, head.since);
    return entry === null;
  };

  // `open`, `request`, or `over` for a request beyond the limit, which is
  // neither read nor shown until another one is decided. While the adder
  // is read from the node the group is held, so that read starts no other;
  // a held group is let go only by the caller that reads it
  const stateOf = async (current, head, isReading = false) => {
    if (!isMember(head)) return 'open';
    const { requests, shown } = current;
    const { chat } = head;
    const isKnown = requests.has(chat);
    const isNew = isKnown ? false : await isAsking(head);
    if (isNew) requests.set(chat, holdOf(head));
    const isAsked = await isRequest(current, head).catch(() => true);
    if (!isAsked) {
      if (isReading || isNew) {
        requests.delete(chat);
        shown.delete(chat);
      }
      return 'open';
    }
    requests.set(chat, holdOf(head));
    if (shown.size < limit) shown.add(chat);
    return shown.has(chat) ? 'request' : 'over';
  };

  const isHeld = (current, chat) => current.requests.has(chat);

  // Of a held group the node is asked only for the entries of `since` and
  // of `about`, one at a time; the account's own appends go as ever
  const isAllowed = (current, method, args) => {
    const held = current.requests.get(args?.chat);
    if (held === undefined || method === 'append') return true;
    const isOne = method === 'read' && args.limit === 1;
    const seq = isOne && Number.isSafeInteger(args.after) ? args.after + 1 : 0;
    return seq > 0 && (seq === held.since || seq === held.about);
  };

  return { stateOf, isHeld, isAllowed };
};

export { createChatRequests };
