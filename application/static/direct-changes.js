import { fitsTarget } from './chat-entry.js';
import {
  applyEntry,
  blankState,
  boundedTime,
  changeAllowed,
  later,
  namedOf,
} from './chat-states.js';

const DIRECT = { kind: 'direct', mode: 'closed' };
const PINS = ['pin', 'unpin'];

const choiceOf = (item) => {
  const { type, opId, seq, userId, period, body } = item;
  let seen = item.seen ?? 0;
  if (type === 'edit') seen = body?.edited ?? item.edited;
  if (type === 'end') seen = body?.at ?? item.at;
  if (type === 'delete' || type === 'restore') seen = seq;
  const choice = {
    type,
    opId,
    seq,
    userId,
    period,
    seen,
    scope: item.chat ?? item.scope,
  };
  if (PINS.includes(type)) {
    choice.at = boundedTime(body?.at ?? item.at ?? 0, period ?? 0);
  }
  return choice;
};

const hold = (held, choice) => {
  const kind = (type) => (type === 'unpin' ? 'pin' : type);
  const same = (item) =>
    item.userId === choice.userId && kind(item.type) === kind(choice.type);
  const index = held.findIndex(same);
  if (index < 0) held.push(choice);
  else if (later(choice, held[index])) held[index] = choice;
};

const apply = (state, choice) => {
  const { type, seq } = choice;
  if (type === 'edit' || type === 'end') {
    if (!later(choice, state[`${type}Order`])) return false;
    state[`${type}Order`] = choice;
    if (type === 'edit') state.edits = [seq];
    else state.end = seq;
    return true;
  }
  if (type === 'react' || type === 'vote') {
    const current = state.order?.[type]?.[choice.userId];
    if (!later(choice, current)) return false;
  }
  const { changed } = applyEntry(state, choice, seq);
  state.past.length = 0;
  return changed;
};

const settleDirect = (state, changes) => {
  const choices = (state.held ?? []).concat(changes.map(choiceOf));
  const held = [];
  let changed = false;
  for (const choice of choices.sort((a, b) => a.seq - b.seq)) {
    if (!state.userId) {
      hold(held, choice);
      continue;
    }
    if (!fitsTarget(choice.type, state.type)) continue;
    const allowed = changeAllowed(DIRECT, state, choice);
    if (allowed === null) hold(held, choice);
    else if (allowed && apply(state, choice)) changed = true;
  }
  state.held = held;
  return changed;
};

const selectedOf = (base, changes, keepPins = false) => {
  const state = blankState(base.opId, base);
  const entries = changes.map((item, index) => ({ ...item, seq: index + 1 }));
  settleDirect(state, entries);
  const selected = new Set(namedOf(state));
  if (keepPins) {
    for (const pin of Object.values(state.order?.pin ?? {})) {
      selected.add(pin.seq);
    }
  }
  return selected;
};

const directChanges = (base, changes, discard) => {
  if (discard) {
    const stored = changes.filter((item) => item.seq > 0);
    const kept = selectedOf(base, stored, true);
    for (const [index, item] of stored.entries()) {
      if (!kept.has(index + 1)) discard(item);
    }
  }
  const selected = selectedOf(base, changes);
  return changes.filter((item, index) => selected.has(index + 1));
};

export { settleDirect, directChanges };
