import { fail, concat, hex, isB64u, b64u } from './canonical.js';
import { ALG_ED25519, hash, hashBody, randomBytes } from './suite.js';

const HEX64 = /^[0-9a-f]{64}$/;
const CONVERSATION = /^[0-9a-f]{64}_[0-9a-f]{64}$/;
const RANDOM_BYTES = 16;
const GENESIS_MAX_BYTES = 1024;
const EVENT_MAX_BYTES = 4096;

const isHex64 = (value) => typeof value === 'string' && HEX64.test(value);

const isConversationId = (value) => {
  if (typeof value !== 'string' || !CONVERSATION.test(value)) return false;
  return value.slice(0, 64) < value.slice(65);
};

const isRandomId = (value) =>
  typeof value === 'string' && value.length === 22 && isB64u(value, 16);

const VALIDATORS = new Map([
  ['device', isHex64],
  ['user', isHex64],
  ['event', isHex64],
  ['conversation', isConversationId],
  ['session', isRandomId],
  ['operation', isRandomId],
  ['admission', isRandomId],
  ['transfer', isRandomId],
  ['invite', isRandomId],
]);

const isId = (kind, value) => {
  const validate = VALIDATORS.get(kind);
  return validate !== undefined && validate(value);
};

const checkId = (kind, value) => {
  if (!isId(kind, value)) fail(`id/${kind}`);
  return value;
};

const isDeviceId = (value) => isId('device', value);
const isUserId = (value) => isId('user', value);
const isEventId = (value) => isId('event', value);

const randomId = () => b64u(randomBytes(RANDOM_BYTES));

const deviceIdOf = async (signPublic) => {
  if (signPublic.length !== 32) fail('id/key-length');
  const material = concat(Uint8Array.of(ALG_ED25519), signPublic);
  return hex(await hash('device-id', material));
};

const userIdOf = async (genesisBody) =>
  hex(await hashBody('user-id', genesisBody, GENESIS_MAX_BYTES));

const eventIdOf = async (eventBody) =>
  hex(await hashBody('event-id', eventBody, EVENT_MAX_BYTES));

const conversationIdOf = (userA, userB) => {
  checkId('user', userA);
  checkId('user', userB);
  if (userA === userB) fail('id/conversation-same');
  const low = userA < userB ? userA : userB;
  const high = userA < userB ? userB : userA;
  return `${low}_${high}`;
};

const peersOf = (conversationId) => {
  checkId('conversation', conversationId);
  return { low: conversationId.slice(0, 64), high: conversationId.slice(65) };
};

const fingerprintRows = (id) => {
  checkId('device', id);
  const rows = [];
  for (let row = 0; row < 4; row++) {
    const groups = [];
    for (let group = 0; group < 4; group++) {
      const start = (row * 4 + group) * 4;
      groups.push(id.slice(start, start + 4));
    }
    rows.push(groups.join(' '));
  }
  return rows;
};

export {
  isHex64,
  isConversationId,
  isRandomId,
  isId,
  checkId,
  isDeviceId,
  isUserId,
  isEventId,
  randomId,
  deviceIdOf,
  userIdOf,
  eventIdOf,
  conversationIdOf,
  peersOf,
  fingerprintRows,
};
