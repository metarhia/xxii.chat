import {
  b64u,
  fail,
  canonicalText,
  hasExactKeys,
  isB64u,
  isCount,
  parseCanonical,
  unb64u,
  utf8,
} from './canonical.js';
import {
  conversationIdOf,
  isConversationId,
  isDeviceId,
  isHex64,
  isUserId,
  randomId,
} from './ids.js';
import { signOperation, verifySignature } from './operation-auth.js';
import { deviceOf } from './account-list.js';
import { sha256Hex } from './hash.js';
import { sha256 } from './suite.js';
import { isHome, sameHome } from './node-home.js';

const VERSION = 3;
const RECORD_MAX_BYTES = 2048;
const PURPOSE = 'conversation';
const POLICY = ['block', 'unblock', 'remove'];
const BASE = ['v', 'kind', 'conversation', 'userId', 'deviceId', 'sig'];
const PAIR = [...BASE, 'peer', 'nonce', 'home', 'seq', 'head'];
const NAMES = {
  request: [...PAIR, 'peerHome'],
  accept: [...PAIR, 'request'],
  policy: [...BASE, 'request', 'prior'],
};

const digestOf = (text) => sha256Hex(utf8(text));

const invitationNonce = async (hash) => {
  if (!isB64u(hash, 32)) fail('conversation/shape');
  const digest = await sha256(utf8(`xxii:invite:${hash}`));
  return b64u(digest.slice(0, 16));
};

const checkShape = (record, kind) => {
  const policy = kind === 'policy';
  if (!Object.hasOwn(NAMES, kind) || !hasExactKeys(record, NAMES[kind])) {
    fail('conversation/fields');
  }
  const valid = policy ? POLICY.includes(record.kind) : record.kind === kind;
  if (record.v !== VERSION || !valid) fail('conversation/kind');
  const { userId, deviceId, conversation, peer, seq, head } = record;
  if (
    !isUserId(userId) ||
    !isDeviceId(deviceId) ||
    !isConversationId(conversation) ||
    !isB64u(record.sig, 64)
  ) {
    fail('conversation/shape');
  }
  if (kind !== 'request' && !isHex64(record.request)) {
    fail('conversation/shape');
  }
  if (policy) {
    if (!isCount(record.prior, Number.MAX_SAFE_INTEGER - 1)) {
      fail('conversation/shape');
    }
    if (!conversation.split('_').includes(userId)) {
      fail('conversation/relation');
    }
    return;
  }
  if (
    !isUserId(peer) ||
    !isB64u(record.nonce, 16) ||
    !isCount(seq) ||
    seq === 0 ||
    !isHex64(head)
  ) {
    fail('conversation/shape');
  }
  if (conversationIdOf(userId, peer) !== conversation) {
    fail('conversation/relation');
  }
  if (!isHome(record.home)) fail('conversation/home');
  if (kind !== 'request') return;
  const { home, peerHome } = record;
  if (!isHome(peerHome)) fail('conversation/home');
  if (sameHome(home, peerHome)) return;
  if (
    !home.endpoint.startsWith('https://') ||
    !peerHome.endpoint.startsWith('https://') ||
    home.endpoint === peerHome.endpoint
  ) {
    fail('conversation/home');
  }
};

const readRecord = (text, kind) => {
  if (typeof text !== 'string' || text.length > RECORD_MAX_BYTES) {
    fail('conversation/size');
  }
  const record = parseCanonical(text, RECORD_MAX_BYTES);
  checkShape(record, kind);
  return record;
};

const sealRecord = async (body, signPrivate) => {
  const sig = await signOperation(signPrivate, body, PURPOSE);
  const text = canonicalText({ ...body, sig });
  readRecord(text, POLICY.includes(body.kind) ? 'policy' : body.kind);
  return { text, body, digest: await digestOf(text) };
};

const bodyOf = (kind, options, peer, nonce) => {
  const { userId, deviceId, home, seq, head } = options;
  return {
    v: VERSION,
    kind,
    conversation: conversationIdOf(userId, peer),
    userId,
    deviceId,
    peer,
    nonce,
    home,
    seq,
    head,
  };
};

const createRequest = async (options) => {
  const { signPrivate, peer, peerHome, hash } = options;
  const nonce = hash === undefined ? randomId() : await invitationNonce(hash);
  const body = bodyOf('request', options, peer, nonce);
  return sealRecord({ ...body, peerHome }, signPrivate);
};

const peerOfRecord = (record, userId) => {
  if (record.userId === userId) return record.peer;
  if (record.peer === userId) return record.userId;
  return fail('conversation/relation');
};

const checkAnswer = (body, asked, local) => {
  const author = local ? asked.userId : asked.peer;
  if (body.userId !== author || body.peer !== peerOfRecord(asked, author)) {
    fail('conversation/relation');
  }
  if (!sameHome(body.home, local ? asked.home : asked.peerHome)) {
    fail('conversation/home');
  }
};

const createAccept = async (options) => {
  const { userId, signPrivate, request, local = false } = options;
  const asked = request.body ?? request;
  const peer = peerOfRecord(asked, userId);
  const body = bodyOf('accept', options, peer, randomId());
  checkAnswer(body, asked, local);
  return sealRecord({ ...body, request: request.digest }, signPrivate);
};

const createPolicy = async (options) => {
  const { userId, deviceId, signPrivate, request, kind, prior } = options;
  if (!POLICY.includes(kind)) fail('conversation/kind');
  const asked = request.body ?? request;
  peerOfRecord(asked, userId);
  const { conversation } = asked;
  const body = {
    v: VERSION,
    kind,
    conversation,
    userId,
    deviceId,
    request: request.digest,
    prior,
  };
  return sealRecord(body, signPrivate);
};

const verifyRecord = async (options) => {
  const {
    text,
    kind,
    lookup,
    request,
    local = false,
    allowRemoved = false,
  } = options;
  const { sig, ...body } = readRecord(text, kind);
  if (kind !== 'request') {
    if (body.request !== request?.digest) fail('conversation/request');
    const asked = request.body ?? request;
    if (body.conversation !== asked.conversation) fail('conversation/relation');
    if (kind === 'accept') checkAnswer(body, asked, local);
  }
  const { userId, deviceId, seq, head } = body;
  const account = await lookup(userId);
  if (account?.userId !== userId) fail('conversation/unknown-user');
  if (kind !== 'policy') {
    if (seq > account.seq) fail('conversation/head');
    const at = seq === account.seq ? account : await lookup(userId, seq);
    if (at?.userId !== userId || at.seq !== seq || at.head !== head) {
      fail('conversation/head');
    }
    const signer = deviceOf(at, deviceId);
    if (signer?.kind !== 'full' || signer.removed) fail('conversation/denied');
  }
  const device = deviceOf(account, deviceId);
  if (device?.kind !== 'full' || (!allowRemoved && device.removed)) {
    fail('conversation/denied');
  }
  const key = unb64u(device.sign, 32);
  const valid = await verifySignature(key, body, sig, PURPOSE);
  if (!valid) {
    fail('conversation/signature');
  }
  return { ...body, digest: await digestOf(text), text };
};

export { createRequest, createAccept, createPolicy, readRecord, verifyRecord };
export { peerOfRecord, digestOf, invitationNonce, isHome, sameHome };
