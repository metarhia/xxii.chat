import {
  fail,
  parseCanonical,
  isPlainObject,
  hasExactKeys,
} from './canonical.js';
import { isRandomId } from './ids.js';

const VERSION = 1;
const MESSAGE_MAX = 16384;
const INNER_MAX = 11000;
const EXCHANGE_MAX = 196608;
const MESSAGES_MAX = 64;
const REVISIONS_MAX = 8;
const PROOF_MAX_BYTES = 65536;
const PROOF_MAX_EVENTS = 64;
const PART_MAX_BYTES = 9000;
const SECRET_MODE = 'secret';
const SAS_MODE = 'sas';
const RESUME_MODE = 'resume';
const POLICIES = ['merge', 'replace'];
const REASONS = ['user', 'timeout', 'error'];

const STATUSES = [
  'created',
  'joined',
  'authenticated',
  'confirmed',
  'admitted',
  'synchronizing',
  'ready',
  'cancelled',
  'expired',
  'failed',
];

const TERMINAL = ['cancelled', 'expired', 'failed'];

const WIRE_KEYS = new Map([
  ['commit', ['v', 't', 'id', 'method', 'commit']],
  [
    'hello',
    ['v', 't', 'id', 'method', 'device', 'eph', 'nonce', 'policy', 'resume'],
  ],
  [
    'offer',
    ['v', 't', 'id', 'method', 'device', 'eph', 'nonce', 'user', 'head'].concat(
      ['gen', 'seq'],
    ),
  ],
  ['sealed', ['v', 't', 'id', 'n', 'ct']],
  ['cancel', ['v', 't', 'id', 'reason']],
]);

const INNER_KEYS = new Map([
  ['proof', ['t', 'mac', 'sig']],
  ['terms', ['t', 'rev', 'perms', 'history', 'admission']],
  ['approve', ['t', 'rev', 'mac', 'pop']],
  ['challenge', ['t', 'enc', 'ct']],
  ['answer', ['t', 'secret']],
  [
    'admitted',
    ['t', 'admission', 'part', 'total', 'genesis', 'events', 'envelopes'],
  ],
]);

const isTerminal = (status) => TERMINAL.includes(status);

const readWire = (text, id) => {
  const isText = typeof text === 'string';
  if (!isText) fail('pairing/message');
  const record = parseCanonical(text, MESSAGE_MAX);
  if (!isPlainObject(record)) fail('pairing/shape');
  const keys = WIRE_KEYS.get(record.t);
  if (keys === undefined || !hasExactKeys(record, keys)) fail('pairing/shape');
  if (record.v !== VERSION) fail('pairing/version');
  if (!isRandomId(record.id) || record.id !== id) fail('pairing/id');
  return record;
};

const readInner = (record) => {
  if (!isPlainObject(record)) fail('pairing/shape');
  const keys = INNER_KEYS.get(record.t);
  if (keys === undefined || !hasExactKeys(record, keys)) fail('pairing/shape');
  return record;
};

export {
  VERSION,
  MESSAGE_MAX,
  INNER_MAX,
  EXCHANGE_MAX,
  MESSAGES_MAX,
  REVISIONS_MAX,
  PROOF_MAX_BYTES,
  PROOF_MAX_EVENTS,
  PART_MAX_BYTES,
  SECRET_MODE,
  SAS_MODE,
  RESUME_MODE,
  POLICIES,
  REASONS,
  STATUSES,
  TERMINAL,
  isTerminal,
  readWire,
  readInner,
};
