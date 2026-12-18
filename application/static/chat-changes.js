import { chatOf, isShown } from './chat-entry.js';
import { TARGETS } from './chat-entry.js';
import { readStored } from './chat-entry.js';
import { applyEntry, blankState, changeAllowed } from './chat-states.js';
import { settleDirect } from './direct-changes.js';
import { isErasing } from './chat-states.js';
import { positionsOf } from './chat-states.js';
import { queryPage } from './query-pages.js';
import { productRecord } from './storage-schema.js';

const STATE = 'chat-state';
const SWEEP_PAGE = 128;
const DUE = 'erase-due';
const GRACE_MS = 5 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const SWEEP_MS = 5 * 60 * 1000;
const SWEEP_ROUNDS = 16;
const OPENED = ['edit', 'end', 'pin', 'unpin'];

const codeOf = (error) => (typeof error?.code === 'string' ? error.code : '');

const unknownTarget = () => ({
  seq: 0,
  type: '',
  userId: '',
  period: null,
  blobs: [],
});

const HELD_MAX = 64;

const bySeq = (a, b) => a.seq - b.seq;

// Applies changes by `changeAllowed`; an undecided one waits in `held`
// until its target's author or the deletion is known. True when the
// state shows otherwise
const settleChanges = (info, state, changes) => {
  if (info.kind === 'direct') return settleDirect(state, changes);
  let pending = changes.concat(state.held ?? []);
  let isChanged = false;
  let isMoving = true;
  while (isMoving) {
    isMoving = false;
    const waiting = [];
    for (const change of pending.sort(bySeq)) {
      const allowed = changeAllowed(info, state, change);
      if (allowed === null) {
        waiting.push(change);
      } else if (allowed && applyEntry(state, change, change.seq).changed) {
        if (change.type === 'delete') state.kept = !isErasing(state, change);
        isChanged = true;
        isMoving = true;
      }
    }
    pending = waiting;
  }
  state.held = pending.slice(-HELD_MAX);
  return isChanged;
};

// The state of each target of changes (edits, reactions, deletions, pins),
// the changes held until they can be decided, and the erasure of deleted
// content when it is due
const createChatChanges = (options) => {
  const { storage, products, report, lockOf, copyOf } = options;
  const { dropRecord, dropScope, checkEntry, leadsAt } = options;

  const stateScope = (chat) => `local:${STATE}:${chat}`;

  const dueScope = (chat) => `local:${DUE}:${chat}`;

  const readState = async (chat, target) => {
    const row = await products.read(target, {
      entity: STATE,
      scope: stateScope(chat),
    });
    return row === null ? null : row.data;
  };

  const writeState = (chat, state) =>
    products.set(STATE, stateScope(chat), state.target, state);

  // The node erases an hour after the period of the deletion
  const dueOf = (period) => (period ?? Date.now()) + HOUR_MS + GRACE_MS;

  const saveState = async (chat, state, deleted, period) => {
    const isErased = state.deleted > 0 && !state.kept;
    if (isErased && state.due === 0) state.due = dueOf(period);
    state.pin = state.pinned && state.deleted === 0 ? state.pinAt : 0;
    await writeState(chat, state);
    if (state.deleted === deleted) return;
    const { target, due } = state;
    if (!isErased) await dropRecord(DUE, dueScope(chat), target);
    else await products.set(DUE, dueScope(chat), target, { chat, target, due });
  };

  const stateLock = (current, chat) => lockOf(current.states, chat);

  const stateFor = async (chat, target) => {
    const known = await readState(chat, target);
    if (known !== null) return known;
    const found = await copyOf(chat).find(target);
    if (found === null || found.erased) {
      return blankState(target, unknownTarget());
    }
    const { type, userId } = readStored(found).entry.header;
    const { seq, period } = found;
    return blankState(target, { seq, type, userId, period, blobs: [] });
  };

  const sameHeld = (a, b) =>
    a.length === b.length && a.every((item, i) => item.seq === b[i].seq);

  const settleOne = async (chat, target, changes, base) => {
    const state = await stateFor(chat, target);
    const { deleted } = state;
    const held = state.held ?? [];
    const isFilled = base !== null && state.userId === '';
    if (isFilled) Object.assign(state, base);
    const isChanged = settleChanges(chatOf(chat), state, changes);
    const removal = changes
      .concat(held)
      .find((change) => change.seq === state.deleted);
    const period = removal?.period;
    const isHeld = !sameHeld(held, state.held);
    if (isChanged || isHeld || isFilled) {
      await saveState(chat, state, deleted, period);
    }
    return isChanged;
  };

  const groupByTarget = (changes) => {
    const byTarget = new Map();
    for (const change of changes) {
      const list = byTarget.get(change.target) ?? [];
      list.push(change);
      byTarget.set(change.target, list);
    }
    return byTarget;
  };

  // Changes go to their targets' states; a base that arrives fills the
  // author of a state that waited for it
  const applyChanges = (current, chat, changes, bases) =>
    stateLock(
      current,
      chat,
    )(async () => {
      const targets = [];
      const byTarget = groupByTarget(changes);
      for (const [target, base] of bases) {
        if (byTarget.has(target)) continue;
        const known = await readState(chat, target);
        if (known === null || known.userId !== '') continue;
        if (await settleOne(chat, target, [], base)) targets.push(target);
      }
      for (const [target, list] of byTarget) {
        try {
          const base = bases.get(target) ?? null;
          if (await settleOne(chat, target, list, base)) targets.push(target);
        } catch (error) {
          if (chat.startsWith('direct:')) throw error;
          if (!codeOf(error).startsWith('entry/')) report(error);
        }
      }
      return targets;
    });

  const leadsOf = (chat, type, userId, seq) => {
    const { kind, mode } = chatOf(chat);
    const isRoster = kind === 'chat' && mode === 'ordinary';
    if (type !== 'delete' || !isRoster) return null;
    return leadsAt(chat, userId, seq);
  };

  const changeIn = async (current, chat, entry) => {
    const parsed = await checkEntry(current, chat, entry);
    if (parsed === null) return null;
    const { type, userId, target } = parsed.header;
    const { seq, period } = entry;
    if (chat.startsWith('direct:')) {
      const { scope, seen, opId } = parsed.header;
      const item = { scope, target, opId, seen, type, userId, seq, period };
      await current.order.change(chat, item);
      if (OPENED.includes(type)) {
        const body = await options.openBody(
          current,
          chat,
          parsed,
          new Set(),
          seq,
        );
        const isPin = type === 'pin' || type === 'unpin';
        if (!body && !isPin) return null;
        if (type === 'edit') item.edited = body.edited;
        else item.at = body?.at ?? 0;
      }
      return item;
    }
    const leads = await leadsOf(chat, type, userId, seq);
    return { target, type, userId, seq, period, leads };
  };

  const baseOf = (entry, header) => ({
    seq: entry.seq,
    type: header.type,
    userId: header.userId,
    period: entry.period,
  });

  const noteChange = async (current, chat, entry, found) => {
    const { header } = readStored(entry).entry;
    const direct = chat.startsWith('direct:');
    if (isShown(header.type) || (direct && header.type === 'profile')) {
      if (direct) await checkEntry(current, chat, entry);
      found.bases.set(header.opId, baseOf(entry, header));
      return;
    }
    if (!Object.hasOwn(TARGETS, header.type)) return;
    const change = await changeIn(current, chat, entry);
    if (change !== null) found.changes.push(change);
  };

  const changesIn = async (current, chat, entries) => {
    const found = { changes: [], bases: new Map() };
    for (const entry of entries) {
      if (entry.erased) continue;
      try {
        await noteChange(current, chat, entry, found);
      } catch (error) {
        if (error.name === 'QuotaExceededError') throw error;
        if (!codeOf(error).startsWith('entry/')) report(error);
      }
    }
    return found;
  };

  // Every stored change entry moves the state of its target here, also
  // without the node; the node's states are not taken on its word
  const learnChanges = async (current, chat, entries) => {
    const { changes, bases } = await changesIn(current, chat, entries);
    if (changes.length === 0 && bases.size === 0) return [];
    return applyChanges(current, chat, changes, bases);
  };

  const isApplied = (state, item) => {
    if (item.seq === 0) return false;
    const marks = [state.deleted, state.restored, state.end];
    return state.edits.includes(item.seq) || marks.includes(item.seq);
  };

  const targetInfo = async (chat, target, bases) => {
    const state = await readState(chat, target);
    const info = state ?? blankState(target, unknownTarget());
    const base = bases.get(target);
    if (info.userId !== '' || base === undefined) return info;
    return { ...info, userId: base.userId };
  };

  // The tab trusts what it gets: a change by an account that may not make
  // it is left out, and so is one whose target is not known yet
  const refusedOf = async (chat, items) => {
    const bases = new Map();
    for (const item of items) {
      if (isShown(item.type)) bases.set(item.opId, item);
    }
    const scope = chatOf(chat);
    const refused = new Set();
    for (const item of items) {
      if (!Object.hasOwn(TARGETS, item.type)) continue;
      const state = await targetInfo(chat, item.target, bases);
      if (isApplied(state, item)) continue;
      const { type, userId } = item;
      const at = item.seq === 0 ? Number.MAX_SAFE_INTEGER : item.seq;
      const leads = await leadsOf(chat, type, userId, at);
      const change = { type, userId, leads };
      if (changeAllowed(scope, state, change) !== true) refused.add(item.opId);
    }
    return refused;
  };

  const keepAllowed = async (chat, items) => {
    const refused = await refusedOf(chat, items);
    return items.filter((item) => !refused.has(item.opId));
  };

  const pinnedStates = async (chat, after, limit) => {
    const where = { pin: { gt: after } };
    const query = { entity: STATE, scope: stateScope(chat), where, limit };
    const page = await queryPage(storage, { ...query, sort: 'pin' }, {});
    const states = [];
    for (const item of page.items) {
      const row = productRecord(item);
      if (row !== null) states.push(row.data);
    }
    const isMore = page.items.length === limit;
    const last = states.at(-1)?.pin ?? 0;
    return { states, next: isMore ? last : 0 };
  };

  const eraseAt = async (copy, seq) => {
    try {
      await copy.erase(seq);
    } catch (error) {
      if (codeOf(error) !== 'ENOTFOUND') throw error;
    }
  };

  const eraseTarget = async (current, { chat, target }) => {
    const state = await readState(chat, target);
    if (state !== null && state.deleted > 0 && !state.kept) {
      const copy = copyOf(chat);
      const found = state.seq > 0 ? null : await copy.find(target);
      const foundSeq = found?.seq ?? 0;
      const seq = state.seq > 0 ? state.seq : foundSeq;
      if (chat.startsWith('direct:')) {
        if (seq > 0) await eraseAt(copy, seq);
        await current.order.drop(chat, target);
        const erase = (at) => eraseAt(copy, at);
        const done = await current.order.eraseChanges(chat, target, erase);
        if (!done) return;
      } else {
        const positions = positionsOf({ ...state, seq }, state.deleted);
        for (const position of positions) await eraseAt(copy, position);
      }
    }
    await dropRecord(DUE, dueScope(chat), target);
  };

  // A failed erasure, as of a full or locked storage, waits and tries again
  const sweepOne = async (current, item) => {
    const row = productRecord(item);
    if (row === null) return;
    try {
      await eraseTarget(current, row.data);
    } catch (error) {
      report(error);
      const due = Date.now() + SWEEP_MS;
      const { chat, target } = row.data;
      await products.set(DUE, dueScope(chat), target, { chat, target, due });
    }
  };

  // Deleted content leaves the copy after its hour closed: by the records
  // `erase-due`, after a restart too, never by a scan of the history
  const sweepDue = async (current) => {
    const where = { due: { lte: Date.now() } };
    const query = { entity: DUE, where, sort: 'due', limit: SWEEP_PAGE };
    for (let round = 0; round < SWEEP_ROUNDS; round++) {
      if (current.closed) return;
      const page = await queryPage(storage, query, {});
      for (const item of page.items) await sweepOne(current, item);
      if (page.items.length < SWEEP_PAGE) return;
    }
  };

  const forget = async (chat) => {
    await dropScope(STATE, stateScope(chat));
    await dropScope(DUE, dueScope(chat));
  };

  return {
    readState,
    writeState,
    stateLock,
    learnChanges,
    refusedOf,
    keepAllowed,
    pinnedStates,
    sweepDue,
    forget,
  };
};

export { createChatChanges, SWEEP_MS };
