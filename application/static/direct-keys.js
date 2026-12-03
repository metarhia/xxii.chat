import { fail, parseCanonical } from './canonical.js';
import { conversationIdOf, peersOf } from './ids.js';
import {
  ENVELOPE_MAX_BYTES,
  acceptEnvelope,
  distribute,
  planDistribution,
} from './key-envelopes.js';
import { directScope, parseScope } from './scopes.js';

const directScopeOf = (userA, userB) =>
  directScope(conversationIdOf(userA, userB));

const peerOf = (scope, userId) => {
  const parsed = parseScope(scope);
  if (parsed.class !== 'direct') fail('direct/scope');
  const { low, high } = peersOf(parsed.conversation);
  if (userId === low) return high;
  if (userId === high) return low;
  return fail('direct/participant');
};

const checkPair = (scope, own, peer) => {
  if (peerOf(scope, own.userId) !== peer.userId) fail('direct/peer');
};

const planDirect = (options) => {
  const { scope, own, peer, keyring, self } = options;
  const { explicit = false, distribution = true, canCreate = true } = options;
  checkPair(scope, own, peer);
  const issue = planDistribution({
    scope,
    owner: own.userId,
    groups: [{ state: own }, { state: peer }],
    keyring,
    self,
    canCreate,
    explicit,
    distribution,
  });
  const relay = planDistribution({
    scope,
    owner: peer.userId,
    groups: [{ state: own }],
    keyring,
    self,
    canCreate: false,
    distribution,
  });
  return { issue, relay };
};

const limitedHistory = (state) => ({
  ...state,
  devices: new Map(
    [...state.devices].map(([id, entry]) => [
      id,
      { ...entry, history: 'none' },
    ]),
  ),
});

const distributeDirect = async (options) => {
  const { scope, own, peer, keyring, sender } = options;
  const { explicit = false, distribution = true, canCreate = true } = options;
  const { mode = 'open' } = options;
  checkPair(scope, own, peer);
  const peerGroup = mode === 'limited' ? limitedHistory(peer) : peer;
  const groups =
    mode === 'blocked'
      ? [{ state: own }]
      : [{ state: own }, { state: peerGroup }];
  const issued = await distribute({
    scope,
    owner: own.userId,
    groups,
    keyring,
    sender,
    canCreate,
    explicit,
    distribution,
  });
  const relayed = await distribute({
    scope,
    owner: peer.userId,
    groups: [{ state: own }],
    keyring,
    sender,
    canCreate: false,
    distribution,
  });
  return { issued, relayed };
};

const acceptDirect = async (options) => {
  const record = parseCanonical(options.text, ENVELOPE_MAX_BYTES);
  peerOf(record.scope, options.local.userId);
  return acceptEnvelope(options);
};

const reconcile = (keyring, scope, owner) => {
  const chain = keyring.chain(scope, owner);
  const active = chain.at(-1) ?? null;
  const concurrent =
    active === null ? [] : chain.filter((ref) => ref.epoch === active.epoch);
  return { active, concurrent };
};

export {
  directScopeOf,
  peerOf,
  planDirect,
  distributeDirect,
  acceptDirect,
  reconcile,
};
