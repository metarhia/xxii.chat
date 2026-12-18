import {
  fail,
  b64u,
  unb64u,
  utf8,
  concat,
  canonical,
  canonicalText,
  parseCanonical,
  prefix,
  hasExactKeys,
} from './canonical.js';
import { sha256, sign, verify } from './suite.js';
import { sealBase, openBase } from './hpke.js';
import { isRandomId } from './ids.js';
import { deviceOf } from './account-list.js';
import { VERSION, MESSAGE_MAX } from './pairing.js';
import { INVITE_VERSION, checkInvitation } from './pairing-invitation.js';
import { createAdminSession, receive } from './pairing-session.js';

const REQUEST_MAX_BYTES = 8192;
const SIGNED_MAX_BYTES = 1024;

const REQUEST_KEYS = ['v', 't', 'id', 'via', 'enc', 'ct'];
const BODY_KEYS = [
  'v',
  'id',
  'via',
  'method',
  'origin',
  'exp',
  'preset',
  'history',
  'head',
  'secret',
  'first',
];

const infoOf = (id) => concat(prefix('pair-confirm'), utf8(`request\0${id}`));

const bodyOf = async (invite, via, first) => {
  const { id, method, origin, exp, preset, history, head, secret } = invite;
  const digest = await sha256(utf8(first));
  const hashed = b64u(digest);
  return {
    v: VERSION,
    id,
    via,
    method,
    origin,
    exp,
    preset,
    history,
    head,
    secret,
    first: hashed,
  };
};

const createRequest = async (options) => {
  const { invite, first, via, signPrivate, admin, now } = options;
  checkInvitation(invite, now);
  if (invite.admin !== admin.deviceId) fail('forward/admin');
  const body = await bodyOf(invite, via, first);
  const signature = await sign(signPrivate, 'pair-sig', body, SIGNED_MAX_BYTES);
  const plain = canonical(
    { body, first, sig: b64u(signature) },
    REQUEST_MAX_BYTES,
  );
  const key = unb64u(admin.enc, 32);
  const aad = new Uint8Array(0);
  const sealed = await sealBase(key, infoOf(invite.id), aad, plain);
  const record = {
    v: VERSION,
    t: 'request',
    id: invite.id,
    via,
    enc: b64u(sealed.enc),
    ct: b64u(sealed.ct),
  };
  const text = canonicalText(record);
  if (text.length > MESSAGE_MAX) fail('forward/size');
  return text;
};

const readRequest = (text) => {
  const isText = typeof text === 'string';
  if (!isText) fail('forward/message');
  const record = parseCanonical(text, MESSAGE_MAX);
  const isShape = hasExactKeys(record, REQUEST_KEYS);
  if (!isShape || record.t !== 'request' || record.v !== VERSION) {
    fail('forward/shape');
  }
  if (!isRandomId(record.id)) fail('forward/id');
  return record;
};

const openRequest = async (options) => {
  const {
    text,
    state,
    encKeys,
    descriptor,
    signPrivate,
    now = Date.now(),
  } = options;
  const record = readRequest(text);
  const member = deviceOf(state, record.via);
  const isMember = member !== null && member.removed === 0;
  if (!isMember || record.via === descriptor.deviceId) fail('forward/via');
  const aad = new Uint8Array(0);
  const plain = await openBase(
    unb64u(record.enc, 32),
    encKeys,
    infoOf(record.id),
    aad,
    unb64u(record.ct),
  );
  const opened = parseCanonical(plain, REQUEST_MAX_BYTES);
  const isShape = hasExactKeys(opened, ['body', 'first', 'sig']);
  if (!isShape || !hasExactKeys(opened.body, BODY_KEYS)) fail('forward/shape');
  const { body, first } = opened;
  const expected = await bodyOf(body, record.via, first);
  const isSame = canonicalText(expected) === canonicalText(body);
  if (!isSame || body.id !== record.id || body.via !== record.via) {
    fail('forward/body');
  }
  const signature = unb64u(opened.sig, 64);
  const key = unb64u(member.sign, 32);
  const isSigned = await verify(
    key,
    'pair-sig',
    body,
    signature,
    SIGNED_MAX_BYTES,
  );
  if (!isSigned) fail('forward/signature');
  const { id, method, origin, exp, preset, history, head, secret } = body;
  const user = state.userId;
  const admin = descriptor.deviceId;
  const fields = { id, method, origin, exp, preset, history, head, secret };
  const invite = { v: INVITE_VERSION, user, admin, ...fields };
  const session = await createAdminSession({
    ...options,
    invite,
    state,
    descriptor,
    signPrivate,
    now,
  });
  const result = await receive(session, first, now);
  return { via: record.via, ...result };
};

export { createRequest, openRequest };
