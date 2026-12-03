import { fail, parseCanonical } from './canonical.js';
import { acceptDirect, distributeDirect, peerOf } from './direct-keys.js';
import { ENVELOPE_MAX_BYTES, canDistribute } from './key-envelopes.js';
import { DEFERRED } from './personal-keys.js';
import { parseScope } from './scopes.js';

const EVERYONE = { has: () => true, size: 1 };

const createDirectKeys = (options) => {
  const { scope, userId, deviceId, runtime, keyring } = options;
  const { members, peerMembers, queue, isStarter = () => false } = options;
  const { mode: modeOf = () => 'open' } = options;
  const personId = peerOf(scope, userId);
  const target = parseScope(scope);
  const local = {
    userId,
    deviceId,
    encKeys: { privateKey: runtime.encPrivate, publicKey: runtime.encPublic },
  };
  let seen = '';
  let forced = false;
  let tail = Promise.resolve();

  const serial = (task) => {
    const next = tail.then(task, task);
    tail = next.catch(() => {});
    return next;
  };

  const resolve = async (id) => {
    if (id === userId) return members();
    return id === personId ? peerMembers() : null;
  };

  const markOf = (own, peer) => {
    const mine = `${own.head}:${own.state.epoch}:${own.distribution}`;
    return `${mine}|${peer.head}:${peer.state.epoch}:${peer.distribution}`;
  };

  const facadeOf = (isAdmin, shared) => ({
    ...keyring,
    markShared: async (ref, tokens) => void shared.push({ ref, tokens }),
    meta: (ref) => {
      const meta = keyring.meta(ref);
      return isAdmin || meta.local ? meta : { ...meta, shared: EVERYONE };
    },
  });

  const run = async (force) => {
    const none = { rotated: null, envelopes: 0 };
    const peerStore = await peerMembers();
    if (peerStore === null) return none;
    const own = await (await members()).status();
    const peer = await peerStore.status();
    const mode = modeOf();
    const mark = `${markOf(own, peer)}|${mode}`;
    if (!force && mark === seen) return none;
    const { state } = own;
    const isIssuer = canDistribute(state, deviceId, target, 'issue');
    if (!state.devices.has(deviceId) || !isIssuer) {
      seen = mark;
      return none;
    }
    const isAdmin = state.admin === deviceId;
    const hasKeys = keyring.chain(scope, userId).length > 0;
    const canCreate = hasKeys || isAdmin || isStarter();
    const shared = [];
    const result = await distributeDirect({
      scope,
      own: state,
      peer: peer.state,
      keyring: facadeOf(isAdmin, shared),
      sender: { deviceId, signPrivate: runtime.signPrivate, state },
      canCreate,
      explicit: forced,
      mode,
      distribution: own.distribution && peer.distribution,
    });
    forced = false;
    const envelopes = [...result.issued.envelopes, ...result.relayed.envelopes];
    await queue.add(envelopes);
    for (const { ref, tokens } of shared) await keyring.markShared(ref, tokens);
    seen = mark;
    const rotated = result.issued.rotated;
    return { rotated, envelopes: envelopes.length };
  };

  const refresh = (force = false) => serial(() => run(force));

  const rotate = () => {
    forced = true;
    return refresh(true);
  };

  const checkScope = (text) => {
    const isText =
      typeof text === 'string' && text.length <= ENVELOPE_MAX_BYTES;
    if (!isText) fail('envelope/size');
    if (parseCanonical(text, ENVELOPE_MAX_BYTES).scope !== scope) {
      fail('envelope/scope');
    }
  };

  const accept = (items) =>
    serial(async () => {
      const results = [];
      for (const { seq, text } of items) {
        try {
          checkScope(text);
          const done = await acceptDirect({ text, local, resolve, keyring });
          if (done.isNew) seen = '';
          results.push({ seq, status: done.isNew ? 'accepted' : 'duplicate' });
        } catch (error) {
          const code = error?.code;
          if (typeof code !== 'string') throw error;
          const status = DEFERRED.has(code) ? 'deferred' : 'rejected';
          results.push({ seq, status, code });
        }
      }
      return results;
    });

  const latest = () => keyring.latest(scope, userId);

  const state = () => {
    const own = keyring.chain(scope, userId);
    const theirs = keyring.chain(scope, personId);
    return {
      keys: own.length + theirs.length,
      epoch: own.at(-1)?.epoch ?? null,
      peerEpoch: theirs.at(-1)?.epoch ?? null,
    };
  };

  return { scope, personId, refresh, rotate, accept, latest, state };
};

export { createDirectKeys };
