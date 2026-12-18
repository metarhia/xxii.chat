import { fail } from './canonical.js';
import { startState, applyEvent, eventIdOf } from './account-list.js';

const BATCH = 32;
const DAMAGES = ['account/fork', 'account/back'];

const stepOf = (state, event) =>
  state === null
    ? startState(event.text, event.period)
    : applyEvent(state, event.text, event.period);

const keptEvents = async (kept, page) => {
  const { state, period } = kept;
  if (page.record.seq < state.seq) fail('account/back');
  const event = page.events[0];
  if (event === undefined) fail('account/head');
  const eventId = await eventIdOf(event.text);
  const isSame =
    event.seq === state.seq &&
    eventId === state.head &&
    event.period === period;
  if (!isSame) fail('account/fork');
  return page.events.slice(1);
};

const checkFounding = (founding, event) => {
  const own = founding[event.seq - 1];
  if (own !== undefined && own.text !== event.text) fail('account/fork');
};

const IDLE = async () => {};

const follow = async (read, userId, kept, options = {}) => {
  const { founding = null, onEvent = IDLE } = options;
  const isFounding = founding !== null && founding.length > 0;
  const start = isFounding ? null : kept;
  let state = start === null ? null : start.state;
  let period = start === null ? 0 : start.period;
  let after = state === null ? 0 : state.seq - 1;
  let isKept = state !== null;
  for (;;) {
    const page = await read(userId, after);
    const events = isKept ? await keptEvents(start, page) : page.events;
    isKept = false;
    for (const event of events) {
      if (event.period < period) fail('account/period');
      if (isFounding) checkFounding(founding, event);
      const applied = await stepOf(state, event);
      state = applied.state;
      period = event.period;
      await onEvent({ seq: event.seq, period, text: event.text });
    }
    if (state === null) fail('account/missing');
    if (state.userId !== userId) fail('account/user');
    const { record } = page;
    const isShort = isFounding && record.seq < founding.length;
    if (isShort) fail('account/back');
    if (state.seq >= record.seq) {
      const isHead = state.seq === record.seq && state.head === record.head;
      if (!isHead) fail('account/head');
      return { state, period, damaged: '' };
    }
    if (page.events.length === 0) fail('account/head');
    after = state.seq;
  }
};

const createAccountCache = (options) => {
  const { read, load, save, onDamage, ownUserId = '' } = options;
  const known = new Map();
  const running = new Map();
  const changed = new Map();
  const hints = new Map();

  const refresh = async (userId, scope) => {
    if (userId === ownUserId) fail('account/own');
    const kept = known.get(userId) ?? null;
    if (kept !== null && kept.damaged !== '') fail(kept.damaged);
    const reader = (id, after) => read(id, after, scope);
    try {
      const next = await follow(reader, userId, kept);
      const isNew = kept === null || next.state.seq !== kept.state.seq;
      known.set(userId, next);
      hints.delete(userId);
      if (isNew) changed.set(userId, next);
      return next.state;
    } catch (error) {
      const isDamage = kept !== null && DAMAGES.includes(error.code);
      if (isDamage) {
        const marked = { ...kept, damaged: error.code };
        known.set(userId, marked);
        changed.set(userId, marked);
        onDamage({ userId, code: error.code });
      }
      throw error;
    }
  };

  const once = (userId, scope) => {
    const current = running.get(userId);
    if (current !== undefined) return current;
    const task = refresh(userId, scope).finally(() => running.delete(userId));
    running.set(userId, task);
    return task;
  };

  const loadMissing = async (userIds) => {
    const missing = userIds.filter((userId) => !known.has(userId));
    if (missing.length === 0) return;
    const loaded = await load(missing);
    loaded.forEach((kept, userId) => {
      if (!known.has(userId)) known.set(userId, kept);
    });
  };

  const flush = async () => {
    if (changed.size === 0) return;
    const written = new Map(changed);
    changed.clear();
    await save(written);
  };

  const isCurrent = (userId) => {
    const kept = known.get(userId);
    if (kept === undefined || kept.damaged !== '') return false;
    const head = hints.get(userId);
    return head === undefined || head === kept.state.head;
  };

  const check = async (userIds, scope = '') => {
    const stateFor = async (userId) => {
      if (userId === ownUserId) fail('account/own');
      return isCurrent(userId) ? known.get(userId).state : once(userId, scope);
    };
    await loadMissing(userIds);
    const states = new Map();
    const errors = [];
    for (let i = 0; i < userIds.length; i += BATCH) {
      const batch = userIds.slice(i, i + BATCH);
      const results = await Promise.allSettled(batch.map(stateFor));
      batch.forEach((userId, j) => {
        const result = results[j];
        if (result.status === 'fulfilled') states.set(userId, result.value);
        else errors.push(result.reason);
      });
    }
    await flush();
    if (errors.length > 0) throw errors[0];
    return states;
  };

  const stateOf = (userId) => {
    const kept = known.get(userId) ?? null;
    return kept === null || kept.damaged !== '' ? null : kept.state;
  };

  const damageOf = (userId) => known.get(userId)?.damaged ?? '';

  const hint = (userId, head) => {
    if (userId !== ownUserId) hints.set(userId, head);
  };

  return { check, hint, stateOf, damageOf };
};

export { follow, createAccountCache };
