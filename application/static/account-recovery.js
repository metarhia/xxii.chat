import { fail } from './canonical.js';
import { randomId } from './ids.js';
import { INTERACTIVE_PERMS } from './identity-records.js';
import { createRecover, importPackage } from './recovery.js';
import { deriveKeys } from './recovery-keys.js';
import {
  createMemoryBackend,
  initStore,
  openStore,
} from './membership-store.js';

const MAX_SIZE = 4 * 1024 * 1024;
const MAX_EVENTS = 2048;
const PAGE = 64;

const exportMembership = async (identity) => {
  const own = await identity.api.identity();
  if (!own) fail('identity/off');
  const store = await identity.useMembership((value) => value);
  const { head, state, conflict } = await store.status();
  if (conflict || !state.recovery) fail('recover/unavailable');
  const events = await store.historyTo(head);
  const text = JSON.stringify({ v: 1, genesis: own.genesis, head, events });
  if (text.length > MAX_SIZE || events.length > MAX_EVENTS) {
    fail('recover/size');
  }
  return text;
};

const recoverAccount = async (identity, args) => {
  const { bundle, credential, expected } = args;
  if (typeof bundle !== 'string' || bundle.length > MAX_SIZE) {
    fail('recover/size');
  }
  const own = await identity.api.identity();
  if (!own || own.userId !== expected) fail('identity/changed');
  const current = await identity.useMembership((store) => store.status());
  if (own.enrolled || current.state.devices.size !== 1) {
    fail('recover/already-linked');
  }
  const { v, genesis, head, events } = JSON.parse(bundle) ?? {};
  const shape =
    v === 1 &&
    typeof genesis === 'string' &&
    Array.isArray(events) &&
    events.length <= MAX_EVENTS;
  if (!shape) fail('recover/bundle');
  const backend = createMemoryBackend();
  await initStore({ backend, genesis });
  const store = await openStore({ backend });
  for (let at = 0; at < events.length; at += PAGE) {
    await store.submitChain(events.slice(at, at + PAGE));
  }
  const { state, conflict } = await store.status();
  if (state.head !== head || conflict || state.userId === own.userId) {
    fail('recover/bundle');
  }
  const secret = await importPackage(credential);
  try {
    const keys = await deriveKeys(secret);
    const record = { ...own.descriptor };
    delete record.sig;
    const { signPrivate, encKeys } = await identity.use((value) => value);
    const made = await createRecover({
      state,
      gen: state.gen + 1,
      keys,
      device: { record, signPrivate, encKeys },
      perms: INTERACTIVE_PERMS,
      recovery: null,
      time: Date.now(),
    });
    return identity.enroll({
      genesis,
      events: [...events, made.text],
      policy: 'replace',
      id: randomId(),
      expected,
    });
  } finally {
    secret.fill(0);
  }
};

export { MAX_SIZE, exportMembership, recoverAccount };
