import { fail, unb64u } from './canonical.js';
import { verify } from './suite.js';
import { randomId } from './ids.js';
import {
  acceptBody,
  checkOffer,
  createTransfer,
  offerTransfer,
  signAccept,
} from './membership.js';

const pendingOf = (status, phase, transfer) => {
  const { pending } = status;
  if (pending === null || pending.phase !== phase) {
    fail(`transfer/${phase}`);
  }
  if (transfer !== undefined && pending.transfer !== transfer) {
    fail('transfer/other');
  }
  return pending;
};

const discardIfMoved = async (store, status, pending) => {
  if (pending.offer.prev === status.head && !status.conflict) return;
  await store.swapPending(pending, null);
  fail('transfer/head-moved');
};

const startTransfer = async ({ store, deviceId, to, transfer }) => {
  const status = await store.status();
  if (status.pending !== null) fail('transfer/pending');
  if (!status.mutable) fail('transfer/blocked');
  const { state } = status;
  if (state.admin !== deviceId) fail('transfer/not-admin');
  if (to === deviceId) fail('transfer/self');
  const id = transfer === undefined ? randomId() : transfer;
  const offer = offerTransfer(state, to, id);
  const record = { phase: 'proposed', transfer: id, to, offer };
  await store.swapPending(null, record);
  return offer;
};

const acceptOffer = async ({ state, offer, deviceId, signPrivate }) => {
  checkOffer(state, offer, deviceId);
  const accept = await signAccept(signPrivate, offer);
  return { transfer: offer.transfer, accept };
};

const recordAcceptance = async ({ store, acceptance }) => {
  const status = await store.status();
  const pending = pendingOf(status, 'proposed', acceptance.transfer);
  await discardIfMoved(store, status, pending);
  const { offer } = pending;
  const entry = status.state.devices.get(offer.to);
  if (entry === undefined) fail('transfer/inactive');
  const body = acceptBody(offer, offer.transfer, offer.from, offer.to);
  const key = unb64u(entry.descriptor.sign);
  const signature = unb64u(acceptance.accept, 64);
  const isValid = await verify(key, 'accept-admin', body, signature, 1024);
  if (!isValid) fail('transfer/pop');
  const next = { ...pending, phase: 'accepted', accept: acceptance.accept };
  await store.swapPending(pending, next);
};

const commitTransfer = async ({ store, deviceId, signPrivate, time }) => {
  const status = await store.status();
  const { pending } = status;
  if (pending !== null && pending.phase === 'committed') {
    fail('transfer/committed');
  }
  const accepted = pendingOf(status, 'accepted');
  await discardIfMoved(store, status, accepted);
  const created = await createTransfer({
    state: status.state,
    issuer: deviceId,
    signPrivate,
    transfer: accepted.transfer,
    to: accepted.to,
    accept: accepted.accept,
    time,
  });
  const committed = { ...accepted, phase: 'committed' };
  const done = await store.commitTransition(created.text, accepted, committed);
  return { text: done.text, eventId: done.eventId };
};

const resumeTransfer = async (store) => {
  const status = await store.resume();
  const { pending } = status;
  if (pending === null) return { phase: 'idle' };
  if (pending.phase !== 'committed') return { phase: pending.phase };
  return {
    phase: 'committed',
    text: pending.event,
    eventId: pending.eventId,
    transfer: pending.transfer,
  };
};

const settleTransfer = async ({ store, eventId }) => {
  const status = await store.resume();
  const pending = pendingOf(status, 'committed');
  if (pending.eventId !== eventId) fail('transfer/other');
  const history = await store.historyTo(status.head);
  if (!history.includes(pending.event)) fail('transfer/unsettled');
  await store.swapPending(pending, null);
};

const cancelTransfer = async (store) => {
  const status = await store.status();
  const { pending } = status;
  if (pending === null) return;
  if (pending.phase === 'committed') fail('transfer/committed');
  await store.swapPending(pending, null);
};

export {
  startTransfer,
  acceptOffer,
  recordAcceptance,
  commitTransfer,
  resumeTransfer,
  settleTransfer,
  cancelTransfer,
};
