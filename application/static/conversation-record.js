import {
  fail,
  b64u,
  canonicalText,
  hasExactKeys,
  isB64u,
  parseCanonical,
} from './canonical.js';
import {
  conversationIdOf,
  isConversationId,
  isDeviceId,
  isEventId,
  isHex64,
  isUserId,
} from './ids.js';
import { signOperation, verifyOperation } from './operation-auth.js';
import { can } from './permissions.js';
import { digestOf } from './protected-operation.js';
import { randomBytes } from './suite.js';
import { directScope, parseScope } from './scopes.js';

const VERSION = 1;
const RECORD_MAX_BYTES = 2048;
const REQUEST_NAMES = [
  'v',
  'kind',
  'conversation',
  'userId',
  'deviceId',
  'membershipHead',
  'peer',
  'nonce',
];
const NAMES = {
  request: [...REQUEST_NAMES, 'sig'],
  accept: [...REQUEST_NAMES, 'request', 'sig'],
};

const bodyOf = (kind, state, deviceId, peer, extra) => {
  const conversation = conversationIdOf(state.userId, peer);
  const base = {
    v: VERSION,
    kind,
    conversation,
    userId: state.userId,
    deviceId,
    membershipHead: state.head,
    peer,
    nonce: b64u(randomBytes(16)),
  };
  return extra === undefined ? base : { ...base, ...extra };
};

const sealRecord = async (body, state, deviceId, signPrivate) => {
  const target = parseScope(directScope(body.conversation));
  if (!can(state, deviceId, 'send-message', target)) {
    fail('conversation/denied');
  }
  const sig = await signOperation(signPrivate, body, 'conversation');
  const text = canonicalText({ ...body, sig });
  if (text.length > RECORD_MAX_BYTES) fail('conversation/size');
  return { text, body, digest: await digestOf(text) };
};

const createRequest = async (options) => {
  const { state, deviceId, signPrivate, peer } = options;
  if (!isUserId(peer)) fail('conversation/peer');
  const body = bodyOf('request', state, deviceId, peer);
  return sealRecord(body, state, deviceId, signPrivate);
};

const createAccept = async (options) => {
  const { state, deviceId, signPrivate, request } = options;
  const peer = request.body.userId;
  if (request.body.peer !== state.userId) fail('conversation/relation');
  const extra = { request: request.digest };
  const body = bodyOf('accept', state, deviceId, peer, extra);
  return sealRecord(body, state, deviceId, signPrivate);
};

const checkShape = (record, kind) => {
  if (!hasExactKeys(record, NAMES[kind])) fail('conversation/fields');
  if (record.v !== VERSION || record.kind !== kind) fail('conversation/kind');
  const isIds =
    isUserId(record.userId) &&
    isUserId(record.peer) &&
    isDeviceId(record.deviceId) &&
    isEventId(record.membershipHead) &&
    isConversationId(record.conversation);
  const isBytes = isB64u(record.nonce, 16) && isB64u(record.sig, 64);
  if (!isIds || !isBytes) fail('conversation/shape');
  const isExtra = kind === 'request' || isHex64(record.request);
  if (!isExtra) fail('conversation/shape');
  const pair = conversationIdOf(record.userId, record.peer);
  if (pair !== record.conversation) fail('conversation/relation');
};

const readRecord = (text, kind) => {
  const isText = typeof text === 'string' && text.length <= RECORD_MAX_BYTES;
  if (!isText) fail('conversation/size');
  const record = parseCanonical(text, RECORD_MAX_BYTES);
  checkShape(record, kind);
  return record;
};

const verifyRecord = async (options) => {
  const { text, kind, resolve, request, allowRevoked = false } = options;
  const record = readRecord(text, kind);
  const { sig, ...body } = record;
  if (kind === 'accept') {
    const isBound = request !== undefined && body.request === request.digest;
    if (!isBound) fail('conversation/request');
    const isPair = request.userId === body.peer && request.peer === body.userId;
    if (!isPair) fail('conversation/relation');
  }
  const store = await resolve(body.userId);
  if (store === null) fail('conversation/unknown-user');
  await verifyOperation({
    store,
    body,
    signature: sig,
    deviceId: body.deviceId,
    head: body.membershipHead,
    purpose: 'conversation',
    capability: 'send-message',
    scope: parseScope(directScope(body.conversation)),
    allowRevoked,
  });
  const digest = await digestOf(text);
  const { conversation, userId, deviceId, peer } = body;
  return { kind, conversation, userId, deviceId, peer, digest, text };
};

const peerOfRecord = (record, userId) => {
  if (record.userId === userId) return record.peer;
  if (record.peer === userId) return record.userId;
  return fail('conversation/relation');
};

export {
  VERSION,
  RECORD_MAX_BYTES,
  createRequest,
  createAccept,
  readRecord,
  verifyRecord,
  peerOfRecord,
};
