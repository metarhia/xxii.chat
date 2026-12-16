import { acceptEnvelope, canDistribute, distribute } from './key-envelopes.js';
import { parseScope, personalScope } from './scopes.js';
import { queueLock } from './queue-lock.js';

const DEFERRED = new Set([
  'envelope/unknown-head',
  'envelope/unknown-recipient-head',
]);

const EVERYONE = { has: () => true, size: 1 };

const sharedView = (keyring, isAdmin, shared) => ({
  ...keyring,
  markShared: async (ref, tokens) => void shared.push({ ref, tokens }),
  meta: (ref) => {
    const meta = keyring.meta(ref);
    return isAdmin || meta.local ? meta : { ...meta, shared: EVERYONE };
  },
});

const acceptEach = async (items, accept) => {
  const results = [];
  for (const { seq, text } of items) {
    try {
      const { isNew } = await accept(text);
      results.push({ seq, status: isNew ? 'accepted' : 'duplicate' });
    } catch (error) {
      const code = error?.code;
      if (typeof code !== 'string') throw error;
      const status = DEFERRED.has(code) ? 'deferred' : 'rejected';
      results.push({ seq, status, code });
    }
  }
  return results;
};

const createPersonalKeys = (options) => {
  const { userId, deviceId, runtime, keyring, members, queue } = options;
  const { onAccepted = () => {} } = options;
  const scope = personalScope(userId);
  const target = parseScope(scope);
  const local = {
    userId,
    deviceId,
    encKeys: { privateKey: runtime.encPrivate, publicKey: runtime.encPublic },
  };
  let seen = '';

  const serial = queueLock();

  const resolve = async (id) => (id === userId ? members() : null);

  const markOf = (status) =>
    `${status.head}:${status.state.epoch}:${status.distribution}`;

  const run = async (force) => {
    const store = await members();
    const status = await store.status();
    const mark = markOf(status);
    if (!force && mark === seen) return { rotated: null, envelopes: 0 };
    const { state } = status;
    const isIssuer = canDistribute(state, deviceId, target, 'issue');
    if (!state.devices.has(deviceId) || !isIssuer) {
      seen = mark;
      return { rotated: null, envelopes: 0 };
    }
    const hasKeys = keyring.chain(scope, userId).length > 0;
    const canCreate = hasKeys || state.admin === deviceId;
    const shared = [];
    const isAdmin = state.admin === deviceId;
    const result = await distribute({
      scope,
      owner: userId,
      groups: [{ state }],
      keyring: sharedView(keyring, isAdmin, shared),
      sender: { deviceId, signPrivate: runtime.signPrivate, state },
      canCreate,
      distribution: status.distribution,
    });
    await queue.add(result.envelopes);
    for (const { ref, tokens } of shared) await keyring.markShared(ref, tokens);
    seen = mark;
    return { rotated: result.rotated, envelopes: result.envelopes.length };
  };

  const refresh = (force = false) => serial(() => run(force));

  const accept = (items) =>
    serial(async () => {
      const results = await acceptEach(items, async (text) => {
        const done = await acceptEnvelope({ text, local, resolve, keyring });
        if (done.isNew) seen = '';
        return done;
      });
      if (results.some(({ status }) => status === 'accepted')) onAccepted();
      return results;
    });

  const latest = () => keyring.latest(scope, userId);

  const state = () => {
    const chain = keyring.chain(scope, userId);
    const newest = chain.at(-1);
    return { keys: chain.length, epoch: newest?.epoch ?? null };
  };

  return { scope, refresh, accept, latest, state };
};

export { sharedView, acceptEach, createPersonalKeys };
