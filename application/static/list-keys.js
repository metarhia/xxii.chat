import { fail, b64u, unb64u, isB64u, isHex } from './canonical.js';
import { canonical, domainBytes, hasExactKeys, isCount } from './canonical.js';
import { randomBytes, hashBody, isAgreementPublic } from './suite.js';
import { sealBase, openBase } from './hpke.js';

const KEY_BYTES = 32;
const PUBLIC_BYTES = 32;
const SEALED_BYTES = KEY_BYTES + 16;
const COMMIT_BYTES = 32;
const INFO_MAX_BYTES = 1024;
const MAX_ACCOUNTS = 1000;
const MAX_NUMBER = 0xffffffff;
const EMPTY = new Uint8Array(0);
const BODY_FIELDS = ['commit', 'envelopes', 'broken'];

const commitOf = async (scope, key) => {
  const body = { scope, key: b64u(key) };
  return b64u(await hashBody('chat-key-commit', body, INFO_MAX_BYTES));
};

const envelopeInfo = (scope, userId, number, commit) => {
  const body = canonical({ scope, userId, number, commit }, INFO_MAX_BYTES);
  return domainBytes('chat-key', body);
};

const isEnvelope = (item) =>
  Array.isArray(item) &&
  item.length === 4 &&
  isHex(item[0], 32) &&
  isCount(item[1], MAX_NUMBER) &&
  isB64u(item[2], PUBLIC_BYTES) &&
  isB64u(item[3], SEALED_BYTES);

const isBroken = (broken) => broken === '' || isB64u(broken, COMMIT_BYTES);

const readKeysBody = (body) => {
  if (!hasExactKeys(body, BODY_FIELDS)) fail('keys/shape');
  const { commit, envelopes, broken } = body;
  if (!isB64u(commit, COMMIT_BYTES) || !isBroken(broken)) fail('keys/shape');
  const isList = Array.isArray(envelopes) && envelopes.length > 0;
  if (!isList || envelopes.length > MAX_ACCOUNTS) fail('keys/shape');
  if (!envelopes.every(isEnvelope)) fail('keys/shape');
  const ids = envelopes.map((item) => item[0]);
  const isSorted = ids.every((id, i) => i === 0 || ids[i - 1] < id);
  if (!isSorted) fail('keys/shape');
  return ids;
};

const checkKeys = (body, options) => {
  const { members, numbers = null } = options;
  const ids = readKeysBody(body);
  const expected = members.toSorted();
  const isSame =
    ids.length === expected.length && ids.every((id, i) => id === expected[i]);
  if (!isSame) fail('keys/members');
  if (numbers === null) return;
  const isNewest = body.envelopes.every(
    (item) => numbers.get(item[0]) === item[1],
  );
  if (!isNewest) fail('keys/members');
};

const byUser = (a, b) => (a.userId < b.userId ? -1 : 1);

const sealFor = async (scope, commit, key, member) => {
  const { userId, number } = member;
  const info = envelopeInfo(scope, userId, number, commit);
  const target = unb64u(member.public, PUBLIC_BYTES);
  const sealed = await sealBase(target, info, EMPTY, key);
  return [userId, number, b64u(sealed.enc), b64u(sealed.ct)];
};

const isPublicText = (text) =>
  isB64u(text, PUBLIC_BYTES) && isAgreementPublic(unb64u(text));

const makeChatKey = async (scope, members, broken = '') => {
  const isSealable = members.every((member) => isPublicText(member.public));
  if (!isSealable) fail('keys/public');
  const key = randomBytes(KEY_BYTES);
  const commit = await commitOf(scope, key);
  const envelopes = [];
  for (const member of members.toSorted(byUser)) {
    envelopes.push(await sealFor(scope, commit, key, member));
  }
  const body = { commit, envelopes, broken };
  readKeysBody(body);
  return { body, key };
};

const openEnvelope = async (envelope, options) => {
  const { scope, commit, keys } = options;
  const info = envelopeInfo(scope, envelope[0], envelope[1], commit);
  const enc = unb64u(envelope[2], PUBLIC_BYTES);
  const sealed = unb64u(envelope[3], SEALED_BYTES);
  return openBase(enc, keys, info, EMPTY, sealed).catch(() => null);
};

const openChatKey = async (body, options) => {
  const { scope, userId, pairOf } = options;
  const envelope = body.envelopes.find((item) => item[0] === userId);
  if (!envelope) fail('keys/absent');
  const keys = await pairOf(envelope[1]);
  const opened = { scope, commit: body.commit, keys };
  const key = await openEnvelope(envelope, opened);
  if (key === null || key.length !== KEY_BYTES) return null;
  const commit = await commitOf(scope, key);
  return commit === body.commit ? key : null;
};

export { KEY_BYTES, MAX_ACCOUNTS, commitOf, checkKeys, makeChatKey };
export { openChatKey, readKeysBody };
