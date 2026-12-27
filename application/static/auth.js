import {
  fail,
  b64u,
  unb64u,
  isB64u,
  hex,
  utf8,
  canonicalText,
  hasExactKeys,
  isPlainObject,
} from './canonical.js';
import { SUITE, hash, hashBody, randomBytes, sign, verify } from './suite.js';
import { PROTOCOL_VERSION } from './protocol.js';
import { bodyOf, readDescriptor, toRecord } from './identity-records.js';
import { isDeviceId, isHex64 } from './ids.js';
import { isRandomId, isUserId, randomId } from './ids.js';
import { conversationIdOf } from './ids.js';
import { isReplica } from './node-home.js';
import { deviceOf, isPresent } from './account-list.js';

const VERSION = 2;
const AUTH_CHANNEL = 'xxii/v1/auth-channel';
const CHANNEL_BYTES = 32;
const CHALLENGE_MAX_BYTES = 1024;
const RESPONSE_MAX_BYTES = 65536;
const MAX_TTL_MS = 30000;
const MAX_EVENTS = 64;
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
  'role',
  'descriptor',
  'channel',
  'sig',
];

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

const checkEvents = (events) => {
  const isShape =
    Array.isArray(events) &&
    events.length > 0 &&
    events.length <= MAX_EVENTS &&
    events.every((event) => typeof event === 'string');
  if (!isShape) fail('auth/events');
};

const checkGuest = (guest, userId) => {
  const names = ['conversation', 'peer', 'replica', 'seq', 'head'];
  if (!hasExactKeys(guest, names)) fail('auth/response-shape');
  const { conversation, peer, replica, seq, head } = guest;
  if (
    !isUserId(peer) ||
    userId === peer ||
    conversation !== conversationIdOf(userId, peer) ||
    !isReplica(replica) ||
    !Number.isSafeInteger(seq) ||
    seq < 1 ||
    !isHex64(head)
  ) {
    fail('auth/response-shape');
  }
};

const checkResponse = (record) => {
  checkVersion(record, 'auth/response-shape');
  const hasEvents = Object.hasOwn(record, 'events');
  const hasGuest = Object.hasOwn(record, 'guest');
  const keys = [...RESPONSE_KEYS];
  if (hasEvents) keys.push('events');
  else if (hasGuest) keys.push('guest');
  if (!hasExactKeys(record, keys)) fail('auth/response-shape');
  if (record.protocol !== PROTOCOL_VERSION) fail('auth/version');
  if (!isHex64(record.challenge)) fail('auth/challenge');
  if (!isUserId(record.userId)) fail('auth/user');
  if (!isDeviceId(record.deviceId)) fail('auth/device');
  if (!isPlainObject(record.descriptor)) fail('auth/descriptor');
  if (!isB64u(record.channel, CHANNEL_BYTES)) fail('auth/response-shape');
  if (!isB64u(record.sig, 64)) fail('auth/signature');
  const replies = [...REPLY_ROLES.values()];
  if (!replies.includes(record.role)) fail('auth/role');
  if (hasEvents) checkEvents(record.events);
  if (hasGuest) checkGuest(record.guest, record.userId);
};

const readResponse = async (input) => {
  const record = toRecord(input, RESPONSE_MAX_BYTES);
  checkResponse(record);
  return { record, body: bodyOf(record) };
};

const createResponse = async (options) => {
  const { challenge, userId, deviceId, descriptor } = options;
  const { signPrivate, events, channel } = options;
  const read = await readChallenge(challenge);
  const role = REPLY_ROLES.get(read.challenge.role);
  const body = {
    v: VERSION,
    protocol: PROTOCOL_VERSION,
    challenge: read.challengeId,
    userId,
    deviceId,
    role,
    descriptor,
    channel,
  };
  if (events !== undefined) body.events = events;
  if (options.guest !== undefined) body.guest = options.guest;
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

const answerChallenge = async (options) => {
  const { challenge, keys, descriptor, userId, events } = options;
  const { expect = {} } = options;
  const channel = channelOf(options.channel);
  const read = await readChallenge(challenge);
  checkExpected(read.challenge, expect);
  return createResponse({
    challenge: read.challenge,
    userId,
    deviceId: keys.deviceId,
    descriptor,
    events,
    guest: options.guest,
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

const checkMember = (state, record, descriptor) => {
  const device = deviceOf(state, record.deviceId);
  if (device === null) fail('auth/unknown-user');
  if (!isPresent(device)) fail('auth/revoked');
  if (device.sign !== descriptor.body.sign) fail('auth/descriptor');
  return device;
};

const signedInOf = (record, sessionId, state, device) => ({
  userId: record.userId,
  deviceId: record.deviceId,
  kind: device.kind,
  admin: state.admin === record.deviceId,
  sessionId,
});

const verifyResponse = async (options) => {
  const { text, issued, lookup, now = Date.now(), expect = {} } = options;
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
  const state = await lookup(record.userId, record.events ?? null);
  if (state === null) fail('auth/unknown-user');
  if (state.userId !== record.userId) fail('auth/user');
  const { guest } = record;
  if (expect.guest !== undefined && expect.guest !== Boolean(guest)) {
    fail('auth/role');
  }
  if (guest && (guest.seq !== state.seq || guest.head !== state.head)) {
    fail('auth/denied');
  }
  const device = checkMember(state, record, descriptor);
  if (guest && device.kind !== 'full') fail('auth/denied');
  const principal = signedInOf(record, challenge.id, state, device);
  return { principal };
};

const createChallengeTable = (options = {}) => {
  const { perOwner = 4, perGroup = Infinity, total = 256 } = options;
  const { now = Date.now, groupOf = () => null } = options;
  const limitOf = (value) => (typeof value === 'function' ? value() : value);
  const entries = new Map();
  const owned = new WeakMap();
  const grouped = new Map();

  const remove = (challengeId) => {
    const entry = entries.get(challengeId);
    if (entry === undefined) return;
    entries.delete(challengeId);
    owned.get(entry.owner)?.delete(challengeId);
    const theirs = grouped.get(entry.group);
    theirs?.delete(challengeId);
    if (theirs?.size === 0) grouped.delete(entry.group);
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
    const group = groupOf(owner);
    const crowd = grouped.get(group) ?? new Set();
    purge([...crowd], at);
    const theirs = grouped.get(group) ?? new Set();
    const isCrowded = () => entries.size >= limitOf(total);
    if (mine.size >= limitOf(perOwner)) fail('auth/too-many');
    if (theirs.size >= limitOf(perGroup)) fail('auth/too-many');
    if (isCrowded()) purge([...entries.keys()], at);
    if (isCrowded()) fail('auth/busy');
    const { challenge, text, challengeId } = read;
    const entry = { owner, group, challenge, text, issuedAt: at };
    entries.set(challengeId, entry);
    mine.add(challengeId);
    theirs.add(challengeId);
    grouped.set(group, theirs);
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

export { AUTH_CHANNEL, CHALLENGE_MAX_BYTES, RESPONSE_MAX_BYTES };
export { originAudience, channelContext, createChallenge, serverChallenge };
export { serverExpect, readChallenge, createResponse, readResponse };
export { answerChallenge, verifyResponse, checkMember, signedInOf };
export { createChallengeTable };
