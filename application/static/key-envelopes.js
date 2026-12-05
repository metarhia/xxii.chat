import {
  fail,
  b64u,
  unb64u,
  isB64u,
  hasExactKeys,
  canonical,
  canonicalText,
  parseCanonical,
  prefix,
  concat,
} from './canonical.js';
import { sealBase, openBase } from './hpke.js';
import { isDeviceId, isEventId, isHex64, isRandomId, isUserId } from './ids.js';
import { mayReceiveKeys, can } from './permissions.js';
import { signOperation, verifyOperation } from './operation-auth.js';
import { involves, parseScope } from './scopes.js';

const VERSION = 1;
const ENVELOPE_MAX_BYTES = 2048;
const BODY_NAMES = [
  'v',
  'scope',
  'owner',
  'userId',
  'deviceId',
  'membershipHead',
  'recipient',
  'recipientUser',
  'recipientHead',
  'admission',
  'epoch',
  'basis',
  'keyId',
  'enc',
  'ct',
];
const NONE = new Uint8Array(0);

const admissionOf = (entry) => entry.admission ?? entry.deviceId;

const tokenOf = (recipient) => `${recipient.deviceId}:${recipient.admission}`;

const infoOf = (body) => {
  const rest = { ...body };
  delete rest.enc;
  delete rest.ct;
  return concat(prefix('envelope-info'), canonical(rest, ENVELOPE_MAX_BYTES));
};

const checkRelations = (body, scope) => {
  const { owner, userId, recipientUser } = body;
  if (scope.class === 'personal') {
    const isOne = owner === userId && userId === recipientUser;
    if (!isOne || scope.userId !== userId) fail('envelope/relation');
    return 'issue';
  }
  const all = [owner, userId, recipientUser];
  if (!all.every((id) => involves(scope, id))) fail('envelope/relation');
  if (owner === userId) return 'issue';
  if (userId === recipientUser) return 'relay';
  return fail('envelope/relation');
};

const distributorCapabilities = (scope, kind) => {
  if (scope.class === 'personal') return ['read-personal', 'write-personal'];
  return kind === 'issue' ? ['read-direct', 'send-message'] : ['read-direct'];
};

const canDistribute = (state, deviceId, scope, kind) => {
  const needed = distributorCapabilities(scope, kind);
  return needed.every((item) => can(state, deviceId, item, scope));
};

const recode = (error) => {
  const code = String(error.code ?? '');
  const isOperation = code.startsWith('operation/');
  if (!isOperation) throw error;
  const wrapped = new Error(`envelope/${code.slice(10)}`);
  wrapped.code = wrapped.message;
  throw wrapped;
};

const createEnvelope = async (options) => {
  const { keyring, ref, sender, recipient } = options;
  const scope = parseScope(ref.scope);
  const userId = sender.state.userId;
  const recipientUser = recipient.state.userId;
  const entry = recipient.state.devices.get(recipient.deviceId);
  if (entry === undefined) fail('envelope/recipient');
  const isAllowed = mayReceiveKeys(recipient.state, recipient.deviceId, scope);
  if (!isAllowed) fail('envelope/recipient-denied');
  const meta = keyring.meta(ref);
  const body = {
    v: VERSION,
    scope: ref.scope,
    owner: ref.owner,
    userId,
    deviceId: sender.deviceId,
    membershipHead: sender.state.head,
    recipient: recipient.deviceId,
    recipientUser,
    recipientHead: recipient.state.head,
    admission: admissionOf(entry),
    epoch: ref.epoch,
    basis: meta.basis,
    keyId: ref.keyId,
  };
  const kind = checkRelations(body, scope);
  if (!canDistribute(sender.state, sender.deviceId, scope, kind)) {
    fail('envelope/sender-denied');
  }
  const key = keyring.material(ref);
  const target = unb64u(entry.descriptor.enc, 32);
  const sealed = await sealBase(target, infoOf(body), NONE, key);
  const full = { ...body, enc: b64u(sealed.enc), ct: b64u(sealed.ct) };
  const sig = await signOperation(sender.signPrivate, full, 'envelope');
  const text = canonicalText({ ...full, sig });
  if (text.length > ENVELOPE_MAX_BYTES) fail('envelope/size');
  return {
    text,
    body: full,
    token: tokenOf({ ...recipient, admission: body.admission }),
  };
};

const checkFields = (record) => {
  const names = [...BODY_NAMES, 'sig'];
  if (!hasExactKeys(record, names)) fail('envelope/fields');
  if (record.v !== VERSION) fail('envelope/version');
  const isIds =
    isUserId(record.owner) &&
    isUserId(record.userId) &&
    isUserId(record.recipientUser) &&
    isDeviceId(record.deviceId) &&
    isDeviceId(record.recipient) &&
    isEventId(record.membershipHead) &&
    isEventId(record.recipientHead);
  const isAdmission = isRandomId(record.admission) || isHex64(record.admission);
  const isNumber = (n) => Number.isSafeInteger(n) && n >= 0 && n <= 0xffffffff;
  const isBytes =
    isB64u(record.enc, 32) && isB64u(record.ct, 48) && isB64u(record.sig, 64);
  const isRest =
    isNumber(record.epoch) &&
    isNumber(record.basis) &&
    isRandomId(record.keyId);
  if (!isIds || !isAdmission || !isBytes || !isRest) fail('envelope/shape');
};

const checkRecipient = async (body, local, resolve) => {
  const store = await resolve(local.userId);
  if (store === null) fail('envelope/unknown-recipient');
  const inspection = await store.inspect(body.recipientHead);
  const { relation } = inspection;
  if (relation === 'unknown') fail('envelope/unknown-recipient-head');
  if (relation === 'branch') fail('envelope/recipient-branch');
  const { known, state } = inspection;
  const entry = known.devices.get(local.deviceId);
  if (entry === undefined) fail('envelope/recipient-inactive');
  if (admissionOf(entry) !== body.admission) fail('envelope/admission');
  const scope = parseScope(body.scope);
  const isAllowed = mayReceiveKeys(known, local.deviceId, scope);
  if (!isAllowed) fail('envelope/recipient-denied');
  if (!state.devices.has(local.deviceId)) fail('envelope/recipient-revoked');
  if (!mayReceiveKeys(state, local.deviceId, scope)) {
    fail('envelope/recipient-denied');
  }
};

const acceptEnvelope = async ({ text, local, resolve, keyring }) => {
  const isText = typeof text === 'string' && text.length <= ENVELOPE_MAX_BYTES;
  if (!isText) fail('envelope/size');
  const record = parseCanonical(text, ENVELOPE_MAX_BYTES);
  checkFields(record);
  const { sig, ...body } = record;
  const scope = parseScope(body.scope);
  const kind = checkRelations(body, scope);
  const isLocal =
    body.recipient === local.deviceId && body.recipientUser === local.userId;
  if (!isLocal) fail('envelope/recipient');
  const senderStore = await resolve(body.userId);
  if (senderStore === null) fail('envelope/unknown-sender');
  try {
    await verifyOperation({
      store: senderStore,
      body,
      signature: sig,
      deviceId: body.deviceId,
      head: body.membershipHead,
      purpose: 'envelope',
      capability: distributorCapabilities(scope, kind),
      scope,
    });
  } catch (error) {
    recode(error);
  }
  await checkRecipient(body, local, resolve);
  let key = null;
  try {
    const enc = unb64u(body.enc, 32);
    key = await openBase(
      enc,
      local.encKeys,
      infoOf(body),
      NONE,
      unb64u(body.ct, 48),
    );
  } catch {
    fail('envelope/open');
  }
  const { owner, epoch, keyId, basis } = body;
  const item = { scope: body.scope, owner, epoch, keyId, key, basis };
  const { ref, isNew } = await keyring.add(item);
  return { ref, isNew, sender: body.deviceId, kind };
};

const recipientsOf = (scope, groups) => {
  const found = [];
  for (const { state } of groups) {
    for (const [deviceId, entry] of state.devices) {
      if (!mayReceiveKeys(state, deviceId, scope)) continue;
      const history = entry.history ?? 'full';
      const admission = admissionOf(entry);
      const head = state.head;
      found.push({ deviceId, userId: state.userId, admission, history, head });
    }
  }
  return found;
};

const basisOf = (groups) =>
  groups.reduce((sum, { state }) => sum + state.epoch, 0);

const floorOf = (groups, owner) =>
  groups.find(({ state }) => state.userId === owner)?.state.epoch ?? 0;

const holds = (keyring, chain, recipient) =>
  chain.some((ref) => keyring.meta(ref).shared.has(tokenOf(recipient)));

const rotationReason = (options, chain, recipients) => {
  const { keyring, groups, explicit } = options;
  const newest = chain.at(-1);
  if (newest === undefined) return 'none';
  if (explicit) return 'explicit';
  if (keyring.meta(newest).basis < basisOf(groups)) return 'basis';
  const newestRefs = chain.filter((ref) => ref.epoch === newest.epoch);
  const isFresh = newestRefs.every((ref) => {
    const meta = keyring.meta(ref);
    return meta.local && meta.shared.size === 0;
  });
  const isNeeded = recipients.some(
    (item) =>
      item.history === 'none' &&
      !holds(keyring, chain, item) &&
      item.deviceId !== options.self,
  );
  return isNeeded && !isFresh ? 'history' : null;
};

const wantedKeys = (chain, recipient) => {
  if (recipient.history === 'full') return chain;
  const newest = chain.at(-1);
  return chain.filter((ref) => ref.epoch >= newest.epoch);
};

const planDistribution = (options) => {
  const { scope: text, owner, groups, keyring, self } = options;
  const { canCreate = true, distribution = true } = options;
  const scope = parseScope(text);
  const none = { rotate: null, grants: [] };
  if (!distribution) return none;
  const recipients = recipientsOf(scope, groups);
  const chain = keyring.chain(text, owner);
  let rotate = null;
  if (canCreate) {
    const reason = rotationReason(options, chain, recipients);
    if (reason !== null) {
      const latest = chain.at(-1);
      const next = latest === undefined ? 0 : latest.epoch + 1;
      const epoch = Math.max(floorOf(groups, owner), next);
      rotate = { reason, epoch, basis: basisOf(groups) };
    }
  }
  const grants = [];
  if (rotate !== null) return { rotate, grants };
  for (const recipient of recipients) {
    if (recipient.deviceId === self) continue;
    for (const ref of wantedKeys(chain, recipient)) {
      const isShared = keyring.meta(ref).shared.has(tokenOf(recipient));
      if (!isShared) grants.push({ ref, recipient });
    }
  }
  return { rotate, grants };
};

const distribute = async (options) => {
  const { keyring, groups, sender } = options;
  const common = { ...options, self: sender.deviceId };
  let plan = planDistribution(common);
  let rotated = null;
  if (plan.rotate !== null) {
    const { epoch, basis, reason } = plan.rotate;
    const { scope, owner } = options;
    rotated = await keyring.generate({ scope, owner, epoch, basis });
    plan = planDistribution({ ...common, explicit: false });
    rotated = { ref: rotated, reason };
  }
  const envelopes = [];
  for (const { ref, recipient } of plan.grants) {
    const group = groups.find(({ state }) => state.userId === recipient.userId);
    const target = { deviceId: recipient.deviceId, state: group.state };
    const created = await createEnvelope({
      keyring,
      ref,
      sender,
      recipient: target,
    });
    envelopes.push({ text: created.text, recipient: recipient.deviceId });
    await keyring.markShared(ref, [created.token]);
  }
  return { envelopes, rotated };
};

export {
  ENVELOPE_MAX_BYTES,
  admissionOf,
  tokenOf,
  canDistribute,
  createEnvelope,
  acceptEnvelope,
  recipientsOf,
  basisOf,
  planDistribution,
  distribute,
};
