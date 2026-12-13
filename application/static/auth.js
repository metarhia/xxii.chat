import {
  fail,
  b64u,
  unb64u,
  isB64u,
  hex,
  utf8,
  canonical,
  canonicalText,
  parseCanonical,
  hasExactKeys,
  isPlainObject,
  isCount,
} from './canonical.js';
import { SUITE, hash, hashBody, randomBytes, sign, verify } from './suite.js';
import { PROTOCOL_VERSION } from './protocol.js';
import { bodyOf, readDescriptor } from './identity-records.js';
import { isDeviceId, isEventId, isHex64 } from './ids.js';
import { isRandomId, isUserId, randomId } from './ids.js';
import { MAX_PROOF_EVENTS } from './membership-cache.js';
import {
  MAX_SUFFIX,
  openAnchored,
  proveAnchored,
} from './membership-anchor.js';

const VERSION = 2;
const AUTH_CHANNEL = 'xxii/v1/auth-channel';
const CHANNEL_BYTES = 32;
const CHALLENGE_MAX_BYTES = 1024;
const RESPONSE_MAX_BYTES = 65536;
const MAX_TTL_MS = 30000;
const ORIGIN_MAX = 256;
const ROLES = ['server'];
const REPLY_ROLES = new Map([['server', 'client']]);

const CHALLENGE_KEYS = [
  'v',
  'protocol',
  'suite',
  'id',
  'nonce',
  'role',
  'audience',
  'ttl',
];

const RESPONSE_KEYS = [
  'v',
  'protocol',
  'challenge',
  'userId',
  'deviceId',
  'head',
  'gen',
  'seq',
  'role',
  'descriptor',
  'channel',
  'sig',
];

const deny = (code, reason) => {
  const error = new Error(reason ? `${code}: ${reason}` : code);
  error.code = code;
  error.reason = reason ?? '';
  throw error;
};

const toRecord = (input, maxBytes) => {
  const isText = typeof input === 'string' || input instanceof Uint8Array;
  if (isText) return parseCanonical(input, maxBytes);
  canonical(input, maxBytes);
  return input;
};

const originAudience = async (origin) => {
  const isText = typeof origin === 'string';
  if (!isText || origin.length === 0 || origin.length > ORIGIN_MAX) {
    fail('auth/audience');
  }
  return hex(await hash('auth', utf8(origin)));
};

const checkVersion = (record, shape) => {
  if (!isPlainObject(record)) fail(shape);
  const isOther = Object.hasOwn(record, 'v') && record.v !== VERSION;
  if (isOther) fail('auth/version');
};

const channelContext = (challengeId) => {
  if (!isHex64(challengeId)) fail('auth/challenge');
  return utf8(challengeId);
};

const channelOf = (bytes) => {
  const isBytes = bytes instanceof Uint8Array;
  if (!isBytes || bytes.length !== CHANNEL_BYTES) fail('auth/binding');
  return b64u(bytes);
};

const checkChallenge = (record) => {
  checkVersion(record, 'auth/challenge-shape');
  if (!hasExactKeys(record, CHALLENGE_KEYS)) fail('auth/challenge-shape');
  const isCurrent = record.protocol === PROTOCOL_VERSION;
  if (!isCurrent || record.suite !== SUITE) fail('protocol/unsupported');
  if (!isRandomId(record.id)) fail('auth/challenge-id');
  if (!isB64u(record.nonce, 32)) fail('auth/nonce');
  if (!ROLES.includes(record.role)) fail('auth/role');
  if (!isHex64(record.audience)) fail('auth/audience');
  const isTtl = Number.isSafeInteger(record.ttl);
  if (!isTtl || record.ttl < 1 || record.ttl > MAX_TTL_MS) fail('auth/ttl');
};

const challengeIdOf = async (challenge) =>
  hex(await hashBody('auth-id', challenge, CHALLENGE_MAX_BYTES));

const describeChallenge = async (record) => {
  checkChallenge(record);
  const text = canonicalText(record);
  const challengeId = await challengeIdOf(record);
  return { challenge: record, text, challengeId };
};

const readChallenge = async (input) =>
  describeChallenge(toRecord(input, CHALLENGE_MAX_BYTES));

const createChallenge = async (options) => {
  const { role, audience, ttl = MAX_TTL_MS } = options;
  return describeChallenge({
    v: VERSION,
    protocol: PROTOCOL_VERSION,
    suite: SUITE,
    id: randomId(),
    nonce: b64u(randomBytes(32)),
    role,
    audience,
    ttl,
  });
};

const serverChallenge = (audience, ttl) =>
  createChallenge({ role: 'server', audience, ttl });

const serverExpect = (audience, channel) => ({
  role: 'server',
  audience,
  channel: channelOf(channel),
});

const ANCHORED_KEYS = ['checkpoint', 'state', 'events'];

const readAnchored = (text) => {
  if (typeof text !== 'string') fail('auth/proof-shape');
  const anchored = parseCanonical(text, RESPONSE_MAX_BYTES);
  if (!hasExactKeys(anchored, ANCHORED_KEYS)) fail('auth/proof-shape');
  const { checkpoint, state, events } = anchored;
  const isShape =
    typeof checkpoint === 'string' &&
    isPlainObject(state) &&
    Array.isArray(events);
  if (!isShape) fail('auth/proof-shape');
  if (events.length > MAX_SUFFIX) fail('auth/proof-size');
  if (!events.every((event) => typeof event === 'string')) {
    fail('auth/proof-shape');
  }
  return anchored;
};

const checkAnchored = (proof) => {
  if (typeof proof.genesis !== 'string') fail('auth/proof-shape');
  readAnchored(proof.anchored);
};

const checkProof = (proof) => {
  if (hasExactKeys(proof, ['genesis', 'anchored'])) {
    checkAnchored(proof);
    return;
  }
  if (!hasExactKeys(proof, ['genesis', 'events'])) fail('auth/proof-shape');
  const { genesis, events } = proof;
  if (typeof genesis !== 'string') fail('auth/proof-shape');
  if (!Array.isArray(events)) fail('auth/proof-shape');
  if (events.length > MAX_PROOF_EVENTS) fail('auth/proof-size');
  if (!events.every((event) => typeof event === 'string')) {
    fail('auth/proof-shape');
  }
};

const checkResponse = (record) => {
  const keys = Object.hasOwn(record, 'proof')
    ? RESPONSE_KEYS.concat('proof')
    : RESPONSE_KEYS;
  checkVersion(record, 'auth/response-shape');
  if (!hasExactKeys(record, keys)) fail('auth/response-shape');
  if (record.protocol !== PROTOCOL_VERSION) fail('auth/version');
  if (!isHex64(record.challenge)) fail('auth/challenge');
  if (!isUserId(record.userId)) fail('auth/user');
  if (!isDeviceId(record.deviceId)) fail('auth/device');
  if (!isEventId(record.head)) fail('auth/head');
  if (!isCount(record.gen) || !isCount(record.seq)) fail('auth/position');
  if (!isPlainObject(record.descriptor)) fail('auth/descriptor');
  if (!isB64u(record.channel, CHANNEL_BYTES)) fail('auth/response-shape');
  if (!isB64u(record.sig, 64)) fail('auth/signature');
  const replies = [...REPLY_ROLES.values()];
  if (!replies.includes(record.role)) fail('auth/role');
  if (Object.hasOwn(record, 'proof')) checkProof(record.proof);
};

const readResponse = async (input) => {
  const record = toRecord(input, RESPONSE_MAX_BYTES);
  checkResponse(record);
  return { record, body: bodyOf(record) };
};

const createResponse = async (options) => {
  const { challenge, userId, deviceId, descriptor, head } = options;
  const { gen, seq, signPrivate, proof, channel } = options;
  const read = await readChallenge(challenge);
  const role = REPLY_ROLES.get(read.challenge.role);
  const body = {
    v: VERSION,
    protocol: PROTOCOL_VERSION,
    challenge: read.challengeId,
    userId,
    deviceId,
    head,
    gen,
    seq,
    role,
    descriptor,
    channel,
  };
  if (proof !== undefined) body.proof = proof;
  const signature = await sign(signPrivate, 'auth', body, RESPONSE_MAX_BYTES);
  const text = canonicalText({ ...body, sig: b64u(signature) });
  await readResponse(text);
  return { text, challengeId: read.challengeId };
};

const checkExpected = (challenge, expect) => {
  const { audience, role } = expect;
  if (role !== undefined && challenge.role !== role) fail('auth/role');
  if (audience !== undefined && challenge.audience !== audience) {
    fail('auth/audience');
  }
};

const checkChannel = (record, expect) => {
  const isExpected = isB64u(expect.channel, CHANNEL_BYTES);
  if (!isExpected || record.channel !== expect.channel) fail('auth/binding');
};

const proofOf = async (genesis, events, anchored) => {
  if (events.length <= MAX_PROOF_EVENTS) return { genesis, events };
  const found = anchored ? await proveAnchored({ genesis, events }) : null;
  if (found === null) fail('auth/proof-size');
  return { genesis, anchored: canonicalText(found) };
};

const proveMembership = async (options) => {
  const { store, deviceId, genesis } = options;
  const { withProof = true, anchored = false } = options;
  const status = await store.status();
  if (!status.state.devices.has(deviceId)) fail('auth/not-member');
  const { userId, head, state } = status;
  const { gen, seq } = state;
  if (!withProof) return { userId, head, gen, seq };
  const events = await store.historyTo(head);
  const proof = await proofOf(genesis, events, anchored);
  return { userId, head, gen, seq, proof };
};

const answerChallenge = async (options) => {
  const { challenge, keys, descriptor, genesis, store, expect = {} } = options;
  const { withProof = true, anchored = false } = options;
  const channel = channelOf(options.channel);
  const read = await readChallenge(challenge);
  checkExpected(read.challenge, expect);
  const { deviceId } = keys;
  const proved = await proveMembership({
    store,
    deviceId,
    genesis,
    withProof,
    anchored,
  });
  return createResponse({
    challenge: read.challenge,
    ...proved,
    deviceId,
    descriptor,
    channel,
    signPrivate: keys.signPrivate,
  });
};

const verifySignature = async (descriptor, record) => {
  const key = unb64u(descriptor.body.sign, 32);
  const signature = unb64u(record.sig, 64);
  const body = bodyOf(record);
  const isValid = await verify(
    key,
    'auth',
    body,
    signature,
    RESPONSE_MAX_BYTES,
  );
  if (!isValid) fail('auth/signature');
};

const viewOf = async (cache, record, anchors) => {
  const known = await cache.get(record.userId);
  if (known !== null) return { store: known, learned: false };
  if (!anchors || cache.book === undefined) fail('auth/unknown-user');
  try {
    const proof = readAnchored(record.proof.anchored);
    const view = await openAnchored({ book: cache.book, proof });
    const { userId } = await view.status();
    if (userId !== record.userId) fail('auth/user');
    return { store: view, learned: false };
  } catch (error) {
    if (error?.code === 'auth/user') throw error;
    return deny('auth/anchor', error?.code ?? error?.message);
  }
};

const learnProof = async (cache, record, anchors = false) => {
  const isAnchored = record.proof?.anchored !== undefined;
  if (isAnchored) return viewOf(cache, record, anchors);
  if (!Object.hasOwn(record, 'proof')) {
    const store = await cache.get(record.userId);
    if (store === null) fail('auth/unknown-user');
    return { store, learned: false };
  }
  try {
    const { genesis, events } = record.proof;
    const learned = await cache.learn({ genesis, events });
    if (learned.userId !== record.userId) fail('auth/user');
    return { store: learned.store, learned: learned.learned };
  } catch (error) {
    if (error?.code === 'auth/user') throw error;
    return deny('auth/proof', error?.code ?? error?.message);
  }
};

const checkPosition = (inspection, record) => {
  const { relation, known } = inspection;
  if (relation === 'unknown') fail('auth/unknown-head');
  if (relation === 'branch') fail('auth/branch');
  const isSame = known.gen === record.gen && known.seq === record.seq;
  if (!isSame) fail('auth/position');
};

const checkActive = (inspection, record, descriptor) => {
  const { known, state } = inspection;
  const { deviceId } = record;
  if (!known.devices.has(deviceId)) fail('auth/inactive');
  const entry = state.devices.get(deviceId);
  if (entry === undefined) {
    fail(state.revoked.has(deviceId) ? 'auth/revoked' : 'auth/inactive');
  }
  const isSame =
    canonicalText(entry.descriptor) === canonicalText(descriptor.body);
  if (!isSame) fail('auth/descriptor');
  return entry;
};

const principalOf = (record, sessionId, inspection, entry) => ({
  userId: record.userId,
  deviceId: record.deviceId,
  perms: entry.perms.slice(),
  head: record.head,
  currentHead: inspection.head,
  gen: record.gen,
  seq: record.seq,
  stale: inspection.relation === 'behind',
  conflict: inspection.conflict === null ? null : inspection.conflict.kind,
  role: record.role,
  sessionId,
  name: entry.descriptor.name,
  kind: entry.descriptor.kind,
  admin: inspection.state.admin === record.deviceId,
});

const verifyResponse = async (options) => {
  const { text, issued, cache, now = Date.now(), expect = {} } = options;
  const { anchors = false } = options;
  const read = await readChallenge(issued.challenge);
  const { challenge, challengeId } = read;
  if (now - issued.issuedAt > challenge.ttl) fail('auth/expired');
  const { record } = await readResponse(text);
  if (record.challenge !== challengeId) fail('auth/challenge');
  checkExpected(challenge, expect);
  checkChannel(record, expect);
  if (record.role !== REPLY_ROLES.get(challenge.role)) fail('auth/role');
  const descriptor = await readDescriptor(record.descriptor);
  if (descriptor.deviceId !== record.deviceId) fail('auth/device');
  await verifySignature(descriptor, record);
  const { store, learned } = await learnProof(cache, record, anchors);
  const inspection = await store.inspect(record.head);
  checkPosition(inspection, record);
  const entry = checkActive(inspection, record, descriptor);
  const principal = principalOf(record, challenge.id, inspection, entry);
  return { principal, learned };
};

const createChallengeTable = (options = {}) => {
  const { perOwner = 4, total = 256, now = Date.now } = options;
  const limitOf = (value) => (typeof value === 'function' ? value() : value);
  const entries = new Map();
  const owned = new WeakMap();

  const remove = (challengeId) => {
    const entry = entries.get(challengeId);
    if (entry === undefined) return;
    entries.delete(challengeId);
    owned.get(entry.owner)?.delete(challengeId);
  };

  const isDead = (entry, at) => at - entry.issuedAt > entry.challenge.ttl;

  const purge = (keys, at) => {
    for (const challengeId of keys) {
      const entry = entries.get(challengeId);
      if (entry !== undefined && isDead(entry, at)) remove(challengeId);
    }
  };

  const issue = (owner, read) => {
    const at = now();
    const mine = owned.get(owner) ?? new Set();
    owned.set(owner, mine);
    purge([...mine], at);
    const isCrowded = () => entries.size >= limitOf(total);
    if (mine.size >= limitOf(perOwner)) fail('auth/too-many');
    if (isCrowded()) purge([...entries.keys()], at);
    if (isCrowded()) fail('auth/busy');
    const { challenge, text, challengeId } = read;
    entries.set(challengeId, { owner, challenge, text, issuedAt: at });
    mine.add(challengeId);
    return { challenge, text, challengeId };
  };

  const take = (owner, challengeId) => {
    const entry = entries.get(challengeId);
    if (entry === undefined || entry.owner !== owner) fail('auth/challenge');
    remove(challengeId);
    return { challenge: entry.challenge, issuedAt: entry.issuedAt };
  };

  const drop = (owner) => {
    const mine = owned.get(owner);
    if (mine === undefined) return;
    for (const challengeId of [...mine]) remove(challengeId);
    owned.delete(owner);
  };

  const count = (owner) => owned.get(owner)?.size ?? 0;

  return { issue, take, drop, count, size: () => entries.size };
};

export {
  VERSION,
  AUTH_CHANNEL,
  CHALLENGE_MAX_BYTES,
  RESPONSE_MAX_BYTES,
  MAX_TTL_MS,
  MAX_PROOF_EVENTS,
  ROLES,
  originAudience,
  channelContext,
  createChallenge,
  serverChallenge,
  serverExpect,
  readChallenge,
  createResponse,
  readResponse,
  answerChallenge,
  proveMembership,
  checkProof,
  learnProof,
  checkPosition,
  checkActive,
  principalOf,
  verifyResponse,
  createChallengeTable,
};
