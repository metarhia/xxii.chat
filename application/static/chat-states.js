import { isDirectScope } from './scopes.js';

const STATE_FIELDS = [
  'target',
  'seq',
  'edits',
  'deleted',
  'deletedBy',
  'restored',
  'due',
  'pinned',
  'pinAt',
  'end',
  'react',
  'vote',
];

const AHEAD_MS = 5 * 60 * 1000;

const byOrder = (left, right) => left - right;

const addSeq = (list, seq) => {
  if (list.includes(seq)) return false;
  list.push(seq);
  list.sort(byOrder);
  return true;
};

const blankState = (target, { seq, type, userId, period, blobs }) => ({
  target,
  seq,
  type,
  userId,
  period,
  blobs,
  edits: [],
  deleted: 0,
  deletedBy: '',
  kept: false,
  restored: 0,
  due: 0,
  pinned: false,
  pinAt: 0,
  end: 0,
  react: {},
  vote: {},
});

const endsOf = (state) => state.ends ?? [state.end];

const positionsOf = (state, below) =>
  [
    state.seq,
    ...state.edits,
    ...Object.values(state.react),
    ...Object.values(state.vote),
    ...endsOf(state),
  ].filter((seq) => seq > 0 && seq < below);

const namedOf = (state) => [
  ...state.edits,
  state.deleted,
  state.restored,
  ...endsOf(state),
  state.pinAt,
  ...Object.values(state.react),
  ...Object.values(state.vote),
];

const isNewer = (state, seq) => seq > Math.max(state.deleted, state.restored);

const later = ({ seen, opId }, current) =>
  !current ||
  seen > current.seen ||
  (seen === current.seen && opId > current.opId);

// A signed time counts no later than five minutes after the period the
// node stored the entry in, or after the own clock while it waits
const boundedTime = (at, period = 0, now = Date.now()) =>
  Math.min(at, (period > 0 ? period : now) + AHEAD_MS);

// Between accounts the later bounded time of a pin or unpin wins, then
// the greater id; the node, which cannot read the time, keeps the id
const laterPin = (a, b) => {
  const left = a.at ?? 0;
  const right = b.at ?? 0;
  if (left !== right) return left > right ? a : b;
  return a.opId > b.opId ? a : b;
};

const directChange = (state, header, seq) => {
  const { type, userId, seen, opId, at } = header;
  if (type === 'end') {
    state.ends ??= [];
    if (!addSeq(state.ends, seq)) return false;
    if (!state.endId || opId > state.endId) {
      state.endId = opId;
      state.end = seq;
    }
    return true;
  }
  const pin = type === 'pin' || type === 'unpin';
  const field = pin ? 'pin' : type;
  state.order ??= {};
  state.order[field] ??= {};
  const choices = state.order[field];
  const current = choices[userId];
  const next = { seen, opId, seq };
  if (current?.opId === opId) return false;
  if (!later(next, current)) return false;
  choices[userId] = next;
  if (pin) {
    next.pinned = type === 'pin';
    if (at !== undefined) next.at = at;
    const best = Object.values(choices).reduce(laterPin);
    state.pinned = best.pinned;
    state.pinAt = best.seq;
  } else {
    state[type][userId] = seq;
  }
  return true;
};

const choose = (state, field, userId, seq) => {
  const current = state[field][userId] ?? 0;
  if (seq <= current) return false;
  state[field][userId] = seq;
  return true;
};

const setPin = (state, seq, pinned) => {
  if (seq <= state.pinAt) return false;
  state.pinned = pinned;
  state.pinAt = seq;
  return true;
};

const CHANGES = {
  edit: (state, userId, seq) => addSeq(state.edits, seq),
  react: (state, userId, seq) => choose(state, 'react', userId, seq),
  vote: (state, userId, seq) => choose(state, 'vote', userId, seq),
  pin: (state, userId, seq) => setPin(state, seq, true),
  unpin: (state, userId, seq) => setPin(state, seq, false),
  end: (state, userId, seq) => {
    if (state.end !== 0 && state.end <= seq) return false;
    state.end = seq;
    return true;
  },
  delete: (state, userId, seq) => {
    if (!isNewer(state, seq)) return false;
    Object.assign(state, { deleted: seq, deletedBy: userId, due: 0 });
    return true;
  },
  restore: (state, userId, seq) => {
    if (!isNewer(state, seq)) return false;
    Object.assign(state, { deleted: 0, deletedBy: '', due: 0, restored: seq });
    state.kept = false;
    return true;
  },
};

// The positions a delete marks for erasure, or a restore takes back
const LISTED = {
  delete: (state, seq) => positionsOf(state, seq),
  restore: (state) => positionsOf(state, state.deleted),
};

// Applies an entry of `type` at `seq` by `userId` to its target's state in
// any order of arrival. `positions` are those erased or restored with it
const applyEntry = (state, header, seq) => {
  const { type, userId, scope } = header;
  const change = CHANGES[type];
  if (change === undefined) return { changed: false, positions: [] };
  const choice = type === 'react' || type === 'vote';
  const current = choice ? state[type][userId] : 0;
  const direct =
    isDirectScope(scope ?? '') &&
    (choice || type === 'pin' || type === 'unpin' || type === 'end');
  const positions = LISTED[type]?.(state, seq) ?? [];
  const changed = direct
    ? directChange(state, header, seq)
    : change(state, userId, seq);
  if (choice && current > 0 && current !== seq) {
    return { changed, positions, past: changed ? current : seq };
  }
  return { changed, positions: changed ? positions : [] };
};

const AUTHORED = ['edit', 'end', 'delete'];
const isModerated = ({ kind, mode }) =>
  kind === 'comments' || (kind === 'chat' && mode !== 'closed');

// The node's administrators may delete in open chats without a lead
const mayDelete = (chat, leads) =>
  isModerated(chat) && (leads !== false || chat.mode === 'open');

// Who may change a target, for a reader that does not trust the node:
// `edit` and `end` its author, `restore` the deleting account, `delete`
// its author or another account where moderation exists and `leads` is
// not false, in open chats also then. `leads` tells whether the roster
// gave the deleting account the lead at the delete's position, null where
// it cannot. `chat` is the result of `chatOf`. `null` while the target's
// author or the deletion is not known yet
const changeAllowed = (chat, state, { type, userId, leads = null }) => {
  if (type === 'restore') {
    return state.deleted === 0 ? null : userId === state.deletedBy;
  }
  if (!AUTHORED.includes(type)) return true;
  if (state.userId === '') return null;
  const isAuthor = userId === state.userId;
  if (type === 'delete') {
    return isAuthor || mayDelete(chat, leads);
  }
  return isAuthor;
};

const isErasing = (state, { userId, leads = null }) =>
  userId === state.userId || leads === true;

const LEADERS = ['owner', 'admin'];

const isLeader = (role) => LEADERS.includes(role);

const ownersIn = (add) => add.filter((item) => item.role === 'owner').length;

// A role of an owner or admin, given or taken, needs an owner; others need
// an owner or admin
const mayChange = (own, current, role) =>
  isLeader(current) || isLeader(role) ? own === 'owner' : isLeader(own);

const founded = (author, { add, remove }) => {
  const isFounder = add.some(
    (item) => item.userId === author && item.role === 'owner',
  );
  const code = isFounder && remove.length === 0 ? '' : 'entry/role';
  return { code, owners: ownersIn(add) };
};

// `roles` holds the current role of the author and of each account the
// entry names, `owners` the number of owners, 0 before the first entry.
// Returns the code of a refusal or '' and the number of owners after it
const membersRule = ({ roles, owners }, author, body) => {
  if (owners === 0) return founded(author, body);
  const own = roles.get(author) ?? null;
  if (own === null) return { code: 'entry/role', owners };
  let after = owners;
  for (const { userId, role } of body.add) {
    const current = roles.get(userId) ?? null;
    if (current === role) continue;
    if (!mayChange(own, current, role)) return { code: 'entry/role', owners };
    if (role === 'owner') after++;
    if (current === 'owner') after--;
  }
  for (const userId of body.remove) {
    const current = roles.get(userId) ?? null;
    if (current === null) return { code: 'entry/member', owners };
    const isSelf = userId === author;
    if (!isSelf && !mayChange(own, current, null)) {
      return { code: 'entry/role', owners };
    }
    if (current === 'owner') after--;
  }
  return { code: after > 0 ? '' : 'entry/owner', owners: after };
};

export {
  STATE_FIELDS,
  blankState,
  positionsOf,
  namedOf,
  isNewer,
  later,
  boundedTime,
  applyEntry,
  changeAllowed,
  isErasing,
  membersRule,
};
