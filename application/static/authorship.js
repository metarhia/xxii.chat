import {
  fail,
  canonicalText,
  hasExactKeys,
  isB64u,
  parseCanonical,
  utf8,
} from './canonical.js';
import { isDeviceId, isEventId, isUserId } from './ids.js';
import { fieldsOf, immutableNames, userFieldOf } from './authorship-rules.js';
import { signOperation, verifyOperation } from './operation-auth.js';

const VERSION = 1;
const PROOF_MAX_BYTES = 1024;
const NAMES = [
  'v',
  'entity',
  'id',
  'userId',
  'deviceId',
  'membershipHead',
  'fields',
  'sig',
];

const readProof = (text) => {
  const isText = typeof text === 'string' && text.length <= PROOF_MAX_BYTES;
  if (!isText) fail('authorship/size');
  const proof = parseCanonical(text, PROOF_MAX_BYTES);
  if (!hasExactKeys(proof, NAMES)) fail('authorship/fields');
  const isShape =
    proof.v === VERSION &&
    typeof proof.entity === 'string' &&
    typeof proof.id === 'string' &&
    isUserId(proof.userId) &&
    isDeviceId(proof.deviceId) &&
    isEventId(proof.membershipHead) &&
    isB64u(proof.sig, 64);
  if (!isShape) fail('authorship/shape');
  const names = immutableNames(proof.entity);
  const fields = proof.fields;
  const isFields =
    names.length > 0 &&
    fields !== null &&
    typeof fields === 'object' &&
    !Array.isArray(fields) &&
    Object.keys(fields).every((name) => names.includes(name));
  if (!isFields) fail('authorship/fields');
  const field = userFieldOf(proof.entity);
  if (fields[field] !== proof.userId) fail('authorship/user');
  return proof;
};

const isSameFields = (a, b) => canonicalText(a) === canonicalText(b);

const checkProof = ({ text, entity, id, record }) => {
  const proof = readProof(text);
  if (proof.entity !== entity || proof.id !== id) fail('authorship/target');
  if (!isSameFields(proof.fields, fieldsOf(entity, record))) {
    fail('authorship/record');
  }
  return proof;
};

const isWellFormed = ({ entity, id, record, state }) => {
  const field = userFieldOf(entity);
  const isTarget = typeof id === 'string' && id.length > 0 && field !== '';
  return isTarget && record?.[field] === state.userId;
};

const sealProof = async (options) => {
  const { entity, id, record, state, deviceId, signPrivate } = options;
  if (!isWellFormed({ entity, id, record, state })) fail('authorship/user');
  const body = {
    v: VERSION,
    entity,
    id,
    userId: state.userId,
    deviceId,
    membershipHead: state.head,
    fields: fieldsOf(entity, record),
  };
  const sig = await signOperation(signPrivate, body, 'authorship');
  const text = canonicalText({ ...body, sig });
  if (utf8(text).byteLength > PROOF_MAX_BYTES) fail('authorship/size');
  return text;
};

const verifyProof = async ({ text, entity, id, record, resolve }) => {
  const proof = checkProof({ text, entity, id, record });
  const { sig, ...body } = proof;
  const store = await resolve(proof.userId);
  if (store === null) fail('authorship/unknown-user');
  const found = await verifyOperation({
    store,
    body,
    signature: sig,
    deviceId: proof.deviceId,
    head: proof.membershipHead,
    purpose: 'authorship',
    allowRevoked: true,
  });
  if (!found.perms.includes('send-message')) fail('authorship/denied');
  return { userId: found.userId, deviceId: found.deviceId };
};

const trustOf = async (options) => {
  const { record, entity, id, resolve } = options;
  const text = record?.proof;
  if (typeof text !== 'string') return 'unverified';
  try {
    await verifyProof({ text, entity, id, record, resolve });
    return 'verified';
  } catch {
    return 'unverified';
  }
};

export {
  VERSION,
  PROOF_MAX_BYTES,
  readProof,
  checkProof,
  sealProof,
  verifyProof,
  trustOf,
};
