import { fail } from './canonical.js';
import { startState, replay, eventIdOf } from './account-list.js';
import { follow } from './account-cache.js';
import { queueLock } from './queue-lock.js';

const FIRST_PERIOD = 1;
const FOUNDING_MAX = 64;

const isKept = (event) =>
  typeof event?.text === 'string' &&
  Number.isSafeInteger(event.period) &&
  typeof event.ordered === 'boolean';

const openAccountStore = async (options) => {
  const { backend, userId } = options;
  const serial = queueLock();
  let events = await backend.load();
  if (!events.every(isKept)) fail('account/corrupt');
  const replayAll = () =>
    replay(
      events.map((event) => event.text),
      events.map((event) => event.period),
    );
  let state = events.length === 0 ? null : await replayAll();
  if (state !== null && state.userId !== userId) fail('account/corrupt');

  const found = (text) =>
    serial(async () => {
      if (state !== null) fail('account/exists');
      const started = await startState(text, FIRST_PERIOD);
      if (started.eventId !== userId) fail('account/user');
      const event = { text, period: FIRST_PERIOD, ordered: false };
      await backend.put(1, event);
      events = [event];
      state = started.state;
      return state;
    });

  const saveOf =
    (ordered) =>
    async ({ seq, period, text }) => {
      const before = events[seq - 1];
      if (before?.ordered) {
        if (before.period !== period) fail('account/fork');
        return;
      }
      const kept = { text, period, ordered };
      await backend.put(seq, kept);
      events[seq - 1] = kept;
    };

  const keptOf = () => {
    const last = events.at(-1);
    return { state, period: last.period, damaged: '' };
  };

  const isSettled = () => events.every((event) => event.ordered);

  const followed = async (read, ordered) => {
    const settled = state !== null && isSettled();
    const founding = settled ? null : events;
    const kept = settled ? keptOf() : null;
    const options = { founding, onEvent: saveOf(ordered) };
    const reader = (id, after) => read(after);
    const result = await follow(reader, userId, kept, options);
    state = result.state;
    return state;
  };

  const pull = (read) => serial(() => followed(read, true));

  const checkKnown = (event) => {
    const before = events[event.seq - 1];
    if (before === undefined) return;
    if (before.text !== event.text) fail('account/fork');
    if (before.ordered && before.period !== event.period) {
      fail('account/fork');
    }
  };

  const listOf = (page) => {
    const kept = events.map((event, i) => ({ ...event, seq: i + 1 }));
    const list = [...kept.slice(0, page[0].seq - 1), ...page];
    const isLinked = list.every((event, i) => event.seq === i + 1);
    if (!isLinked) fail('entry/prior');
    return list.map(({ seq, period, text }) => ({ seq, period, text }));
  };

  const learn = async (page) => {
    page.forEach(checkKnown);
    const list = listOf(page);
    const head = await eventIdOf(list.at(-1).text);
    const record = { seq: list.length, head };
    const read = async (after) => ({ record, events: list.slice(after) });
    return serial(() => followed(read, false));
  };

  const founding = () => {
    if (events.length > FOUNDING_MAX) fail('account/founding');
    return events.map((event) => event.text);
  };

  return {
    userId,
    state: () => state,
    texts: () => events.map((event) => event.text),
    periods: () => events.map((event) => event.period),
    founding,
    found,
    pull,
    learn,
  };
};

export { openAccountStore };
