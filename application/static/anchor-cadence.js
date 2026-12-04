import {
  createAnchorEvent,
  dueAnchor,
  isAnchorEvent,
} from './membership-anchor.js';

const lastAnchor = async (store) => {
  let last = 0;
  for (const { record } of await store.checkpoints()) {
    if (isAnchorEvent(record) && record.seq > last) last = record.seq;
  }
  return last;
};

const anchorIfDue = async (options) => {
  const { store, deviceId, signPrivate, now = Date.now } = options;
  const status = await store.status();
  const { state } = status;
  if (state.admin !== deviceId || !status.mutable) return null;
  if (!dueAnchor(state, await lastAnchor(store))) return null;
  const made = await createAnchorEvent({
    state,
    issuer: deviceId,
    signPrivate,
    time: now(),
  });
  return store.submit(made.text, { local: true });
};

export { lastAnchor, anchorIfDue };
