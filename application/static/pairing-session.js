import {
  fail,
  b64u,
  unb64u,
  isB64u,
  canonical,
  canonicalText,
  parseCanonical,
} from './canonical.js';
import { generateAgreement, randomBytes, sign, verify } from './suite.js';
import { randomId, isRandomId, fingerprintRows } from './ids.js';
import { readDescriptor, answerEnc } from './identity-records.js';
import { MAX_EVENTS, admitBinding, admitPopBody } from './membership.js';
import { createAdmit, replay } from './membership.js';
import { checkPerms, normalizePerms, presetPerms } from './permissions.js';
import {
  DEFAULT_TTL_MS,
  isSecretMethod,
  checkInvitation,
} from './pairing-invitation.js';
import {
  VERSION,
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
  STATUSES,
  isTerminal,
  readWire,
  readInner,
} from './pairing.js';
import {
  transcriptOf,
  termsTranscript,
  commitOf,
  deriveKeys,
  proofMac,
  verifyProofMac,
  approveMac,
  verifyApproveMac,
  sealInner,
  openInner,
} from './pairing-keys.js';

const HISTORIES = ['full', 'none'];
const ADMITTED = STATUSES.indexOf('admitted');
const EVENT_MAX_BYTES = 4096;
const GENESIS_MAX_BYTES = 1024;

const ROLES = {
  admin: { name: 'A', peer: 'B', send: 'AB', recv: 'BA' },
  join: { name: 'B', peer: 'A', send: 'BA', recv: 'AB' },
};

const modeOf = (method, isResume) => {
  if (isResume) return RESUME_MODE;
  return isSecretMethod(method) ? SECRET_MODE : SAS_MODE;
};

const patch = (session, values) => ({ ...session, ...values });

const isAdmitted = (session) => STATUSES.indexOf(session.status) >= ADMITTED;

const cancelText = (session, reason) =>
  canonicalText({ v: VERSION, t: 'cancel', id: session.id, reason });

const ended = (session, status, error) => {
  const quiet = { eph: null, secret: null, keys: null, pop: null };
  const next = patch(session, { status, error, ...quiet });
  return { session: next, out: [cancelText(session, 'error')], error };
};

const failed = (session, error) => {
  if (isAdmitted(session)) return { session, out: [], error };
  const status = error === 'pairing/expired' ? 'expired' : 'failed';
  return ended(session, status, error);
};

const account = (session, size) => {
  const bytes = session.bytes + size;
  const count = session.count + 1;
  if (bytes > EXCHANGE_MAX || count > MESSAGES_MAX) fail('pairing/limit');
  return patch(session, { bytes, count });
};

const emit = (session, record) => {
  const text = canonicalText(record);
  return { session: account(session, text.length), text };
};

const sealOut = async (session, inner) => {
  const { id, sendN, role } = session;
  const key = session.keys[`enc${ROLES[role].send}`];
  const direction = ROLES[role].send;
  const record = await sealInner(key, id, direction, sendN, inner);
  const text = canonicalText(record);
  const next = account(session, text.length);
  return { session: patch(next, { sendN: sendN + 1 }), text };
};

const openSealed = async (session, wire) => {
  if (session.keys === null) fail('pairing/state');
  if (wire.n !== session.recvN) fail('pairing/replay');
  const { role } = session;
  const key = session.keys[`enc${ROLES[role].recv}`];
  const plain = await openInner(key, wire, ROLES[role].recv);
  const inner = readInner(parseCanonical(plain, INNER_MAX));
  return { session: patch(session, { recvN: session.recvN + 1 }), inner };
};

const peerRecord = (session) =>
  session.role === 'admin' ? session.hello.device : session.offer.device;

const checkEph = (text) => {
  if (!isB64u(text, 32)) fail('pairing/eph');
};

const baseFields = (session) => {
  const { id, method, mode, origin, offer, hello } = session;
  return { v: VERSION, id, method, mode, origin, a: offer, b: hello };
};

const derive = async (session) => {
  const fields = baseFields(session);
  const base = await transcriptOf(fields);
  const isAdmin = session.role === 'admin';
  const peerEph = isAdmin ? session.hello.eph : session.offer.eph;
  const keys = await deriveKeys({
    privateKey: session.eph.privateKey,
    peerPublic: unb64u(peerEph, 32),
    secret: session.secret,
    base,
  });
  return patch(session, { base, keys, status: 'joined' });
};

const proofOf = async (session) => {
  const { name } = ROLES[session.role];
  const key = session.keys[`mac${name}`];
  const mac = await proofMac(key, session.base);
  const body = { t0: b64u(session.base), role: name };
  const signature = await sign(session.own.signPrivate, 'pair-sig', body, 256);
  return { t: 'proof', mac: b64u(mac), sig: b64u(signature) };
};

const sendProof = async (session) => {
  const inner = await proofOf(session);
  return sealOut(session, inner);
};

const createEntropy = async (options) => {
  const { eph = null } = options;
  const pair = eph === null ? await generateAgreement() : eph;
  return { eph: pair, nonce: options.nonce ?? randomBytes(16) };
};

const reviewDevice = (record) => ({
  deviceId: record.deviceId,
  name: record.name,
  kind: record.kind,
  fingerprint: fingerprintRows(record.deviceId),
});

const baseSession = (role, options, extra) => {
  const { descriptor, signPrivate, encKeys = null } = options;
  return {
    v: VERSION,
    role,
    status: 'created',
    error: '',
    own: { descriptor, signPrivate, encKeys },
    user: '',
    head: '',
    gen: 0,
    seq: 0,
    policy: 'merge',
    commit: null,
    hello: null,
    offer: null,
    base: null,
    keys: null,
    sendN: 0,
    recvN: 0,
    bytes: 0,
    count: 0,
    peerProof: false,
    rev: 0,
    terms: null,
    approved: 0,
    peerApproved: 0,
    pop: null,
    answered: false,
    parts: [],
    admitted: null,
    ...extra,
  };
};

const createAdminSession = async (options) => {
  const { invite, descriptor, state, completion = null } = options;
  const { now = Date.now() } = options;
  checkInvitation(invite, now);
  const isResume = completion !== null;
  const mode = modeOf(invite.method, isResume);
  const known = new Set();
  let place = { user: '', head: '', gen: 0, seq: 0 };
  if (isResume) {
    const { v, id, user, deviceId, head, gen, seq } = completion;
    const isSame = v === VERSION && id === invite.id && user === invite.user;
    if (!isSame || !isRandomId(id)) fail('pairing/completion');
    known.add(deviceId);
    place = { user, head, gen, seq };
  } else {
    const isAdmin = state.admin === descriptor.deviceId;
    if (!isAdmin) fail('pairing/not-admin');
    if (invite.user !== state.userId) fail('pairing/user');
    if (invite.admin !== descriptor.deviceId) fail('pairing/admin');
    if (invite.head !== state.head) fail('pairing/stale-head');
    for (const id of state.devices.keys()) known.add(id);
    for (const id of state.revoked) known.add(id);
    const { userId: user, head, gen, seq } = state;
    place = { user, head, gen, seq };
  }
  const { eph, nonce } = await createEntropy(options);
  const secret = invite.secret === null ? null : unb64u(invite.secret, 16);
  const offer = {
    device: descriptor,
    eph: b64u(eph.publicKey),
    nonce: b64u(nonce),
    ...place,
  };
  const { id, method, origin, exp, preset } = invite;
  return baseSession('admin', options, {
    method,
    mode,
    id,
    origin,
    exp,
    eph,
    secret,
    offer,
    known,
    completion,
    preset,
    invitedHistory: invite.history,
    ...place,
  });
};

const createJoinSession = async (options) => {
  const { target, descriptor, resume = null, policy = 'merge' } = options;
  const { now = Date.now() } = options;
  if (!POLICIES.includes(policy)) fail('pairing/policy');
  const isInvite = Object.hasOwn(target, 'id');
  const isResume = resume !== null;
  if (isInvite) checkInvitation(target, now);
  const { method, origin } = target;
  const mode = modeOf(method, isResume);
  const isSas = mode === SAS_MODE;
  if (isSas === isInvite && !isResume) fail('pairing/target');
  const id = options.id ?? target.id;
  if (!isRandomId(id)) fail('pairing/id');
  const { eph, nonce } = await createEntropy(options);
  const secret = target.secret ? unb64u(target.secret, 16) : null;
  const hello = {
    device: descriptor,
    eph: b64u(eph.publicKey),
    nonce: b64u(nonce),
    policy,
    resume: isResume,
  };
  const { ttl = DEFAULT_TTL_MS } = options;
  const exp = isInvite ? target.exp : now + ttl;
  const expect = isInvite ? target : { ...resume };
  const extra = { method, mode, id, origin, exp, eph, secret, hello, policy };
  const session = baseSession('join', options, { ...extra, expect });
  const first = { v: VERSION, id, method };
  if (!isSas) {
    const record = { ...first, t: 'hello', ...hello };
    const sent = emit(session, record);
    return { session: sent.session, out: [sent.text] };
  }
  const digest = await commitOf({ ...first, ...hello });
  const record = { ...first, t: 'commit', commit: b64u(digest) };
  const sent = emit(session, record);
  return { session: patch(sent.session, { commit: digest }), out: [sent.text] };
};

const checkOffer = async (session, wire) => {
  if (session.status !== 'created' || session.offer !== null) {
    fail('pairing/state');
  }
  if (wire.method !== session.method) fail('pairing/method');
  checkEph(wire.eph);
  if (!isB64u(wire.nonce, 16)) fail('pairing/nonce');
  const device = await readDescriptor(wire.device);
  const { deviceId } = device;
  if (deviceId === session.own.descriptor.deviceId) fail('pairing/self');
  const { gen, seq } = wire;
  const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
  if (!isCount(gen) || !isCount(seq) || seq > MAX_EVENTS) {
    fail('pairing/position');
  }
  const { expect } = session;
  const isInvite = Object.hasOwn(expect, 'admin');
  if (isInvite && deviceId !== expect.admin) fail('pairing/admin');
  if (expect.user !== undefined && wire.user !== expect.user) {
    fail('pairing/user');
  }
  if (isInvite && wire.head !== expect.head) fail('pairing/head');
  const { eph, nonce, user, head } = wire;
  return { device: device.record, eph, nonce, user, head, gen, seq };
};

const joinOffer = async (session, wire) => {
  const offer = await checkOffer(session, wire);
  const { user, head, gen, seq } = offer;
  const placed = patch(session, { offer, user, head, gen, seq });
  let next = await derive(placed);
  const out = [];
  if (session.mode === SAS_MODE) {
    const record = { v: VERSION, t: 'hello', id: session.id };
    const method = session.method;
    const sent = emit(next, { ...record, method, ...next.hello });
    next = sent.session;
    out.push(sent.text);
  }
  const proof = await sendProof(next);
  out.push(proof.text);
  return { session: proof.session, out };
};

const checkHello = async (session, wire) => {
  if (session.status !== 'created' || session.hello !== null) {
    fail('pairing/state');
  }
  if (wire.method !== session.method) fail('pairing/method');
  const isResume = session.mode === RESUME_MODE;
  if (wire.resume !== isResume) fail('pairing/resume');
  checkEph(wire.eph);
  if (!isB64u(wire.nonce, 16)) fail('pairing/nonce');
  if (!POLICIES.includes(wire.policy)) fail('pairing/policy');
  const device = await readDescriptor(wire.device);
  const { deviceId } = device;
  if (deviceId === session.own.descriptor.deviceId) fail('pairing/self');
  if (isResume !== session.known.has(deviceId)) fail('pairing/device');
  const { eph, nonce, policy, resume } = wire;
  return { device: device.record, eph, nonce, policy, resume };
};

const adminCommit = (session, wire) => {
  const isFirst = session.status === 'created' && session.commit === null;
  if (session.mode !== SAS_MODE || !isFirst) fail('pairing/state');
  if (wire.method !== session.method) fail('pairing/method');
  const commit = unb64u(wire.commit, 32);
  const next = patch(session, { commit });
  const record = { v: VERSION, t: 'offer', id: session.id };
  const sent = emit(next, { ...record, method: session.method, ...next.offer });
  return { session: sent.session, out: [sent.text] };
};

const adminHello = async (session, wire) => {
  const hello = await checkHello(session, wire);
  const out = [];
  let next = session;
  if (session.mode === SAS_MODE) {
    if (session.commit === null) fail('pairing/order');
    const first = { v: VERSION, id: session.id, method: session.method };
    const digest = await commitOf({ ...first, ...hello });
    const isSame = b64u(digest) === b64u(session.commit);
    if (!isSame) fail('pairing/commit');
  } else {
    const record = { v: VERSION, t: 'offer', id: session.id };
    const sent = emit(next, {
      ...record,
      method: session.method,
      ...next.offer,
    });
    next = sent.session;
    out.push(sent.text);
  }
  next = await derive(patch(next, { hello, policy: hello.policy }));
  const proof = await sendProof(next);
  out.push(proof.text);
  return { session: proof.session, out };
};

const defaultTerms = (session) => ({
  perms: presetPerms(session.preset),
  history: session.invitedHistory,
  admission: randomId(),
});

const sendTerms = async (session, terms) => {
  const rev = session.rev + 1;
  if (rev > REVISIONS_MAX) fail('pairing/revisions');
  const { perms, history, admission } = terms;
  const inner = { t: 'terms', rev, perms, history, admission };
  const sent = await sealOut(session, inner);
  const reset = { terms, rev, approved: 0, peerApproved: 0 };
  return { session: patch(sent.session, reset), out: [sent.text] };
};

const completionParts = (completion) => {
  const { admission, genesis, events } = completion;
  const chunks = [[]];
  let size = 0;
  for (const event of events) {
    const bytes = canonical(event, EVENT_MAX_BYTES).length;
    const last = chunks.at(-1);
    if (size + bytes > PART_MAX_BYTES && last.length > 0) {
      chunks.push([]);
      size = 0;
    }
    chunks.at(-1).push(event);
    size += bytes;
  }
  const total = chunks.length;
  return chunks.map((list, part) => ({
    t: 'admitted',
    admission,
    part,
    total,
    genesis: part === 0 ? genesis : null,
    events: list,
    envelopes: [],
  }));
};

const sendParts = async (session, completion) => {
  let next = session;
  const out = [];
  for (const inner of completionParts(completion)) {
    const sent = await sealOut(next, inner);
    next = sent.session;
    out.push(sent.text);
  }
  return { session: next, out };
};

const handleProof = async (session, inner) => {
  if (session.peerProof) fail('pairing/duplicate');
  const peer = ROLES[session.role].peer;
  const key = session.keys[`mac${peer}`];
  const mac = unb64u(inner.mac, 32);
  const isMac = await verifyProofMac(key, session.base, mac);
  if (!isMac) fail('pairing/mac');
  const body = { t0: b64u(session.base), role: peer };
  const record = peerRecord(session);
  const signature = unb64u(inner.sig, 64);
  const isSigned = await verify(
    unb64u(record.sign, 32),
    'pair-sig',
    body,
    signature,
    256,
  );
  if (!isSigned) fail('pairing/signature');
  const next = patch(session, { peerProof: true, status: 'authenticated' });
  if (session.role === 'join') return { session: next, out: [] };
  if (session.mode === RESUME_MODE) {
    const sent = await sendParts(next, session.completion);
    return {
      session: patch(sent.session, { status: 'admitted' }),
      out: sent.out,
    };
  }
  return sendTerms(next, defaultTerms(next));
};

const checkTerms = (session, inner) => {
  const { rev, perms, history, admission } = inner;
  const isRev = Number.isSafeInteger(rev) && rev > session.rev;
  if (!isRev || rev > REVISIONS_MAX) fail('pairing/rev');
  checkPerms(perms, 'pairing/perms');
  if (!HISTORIES.includes(history)) fail('pairing/history');
  if (!isRandomId(admission)) fail('pairing/admission');
  const known = session.terms;
  if (known !== null && known.admission !== admission) {
    fail('pairing/admission');
  }
};

const joinTerms = (session, inner) => {
  const states = ['authenticated', 'confirmed'];
  if (!states.includes(session.status) || session.mode === RESUME_MODE) {
    fail('pairing/state');
  }
  checkTerms(session, inner);
  const { rev, perms, history, admission } = inner;
  const terms = { perms, history, admission };
  const next = patch(session, {
    terms,
    rev,
    approved: 0,
    peerApproved: 0,
    status: 'authenticated',
  });
  return { session: next, out: [] };
};

const positionOf = (session) => ({
  userId: session.user,
  gen: session.gen,
  seq: session.seq + 1,
  prev: session.head,
});

const checkPop = async (session, pop) => {
  const record = peerRecord(session);
  const { deviceId } = record;
  const body = admitPopBody(
    positionOf(session),
    session.terms.admission,
    deviceId,
  );
  const isValid = await verify(
    unb64u(record.sign, 32),
    'admit-pop',
    body,
    unb64u(pop, 64),
    1024,
  );
  if (!isValid) fail('pairing/pop');
};

const handleApprove = async (session, inner) => {
  const states = ['authenticated', 'confirmed'];
  const isState = states.includes(session.status) && session.terms !== null;
  if (!isState || session.mode === RESUME_MODE) fail('pairing/state');
  const { rev } = inner;
  if (!Number.isSafeInteger(rev) || rev > session.rev) fail('pairing/rev');
  if (rev < session.rev) return { session, out: [] };
  const isAdmin = session.role === 'admin';
  if (isAdmin) {
    if (typeof inner.pop !== 'string') fail('pairing/pop');
    await checkPop(session, inner.pop);
  } else if (inner.pop !== null) {
    fail('pairing/pop');
  }
  const terms = await termsTranscript(session.base, session.terms, rev);
  const peer = ROLES[session.role].peer;
  const key = session.keys[`mac${peer}`];
  const isMac = await verifyApproveMac(key, terms, unb64u(inner.mac, 32));
  if (!isMac) fail('pairing/mac');
  const pop = isAdmin ? inner.pop : session.pop;
  const next = patch(session, { peerApproved: rev, pop });
  const status = next.approved === rev ? 'confirmed' : next.status;
  return { session: patch(next, { status }), out: [] };
};

const joinChallenge = async (session, inner) => {
  const isReady = session.status === 'confirmed' && !session.answered;
  if (!isReady || session.mode === RESUME_MODE) fail('pairing/state');
  const { deviceId } = session.own.descriptor;
  const binding = admitBinding(
    positionOf(session),
    session.terms.admission,
    deviceId,
  );
  const challenge = { enc: unb64u(inner.enc, 32), ct: unb64u(inner.ct) };
  const secret = await answerEnc(session.own.encKeys, binding, challenge);
  const next = patch(session, { answered: true });
  const sent = await sealOut(next, { t: 'answer', secret: b64u(secret) });
  return { session: sent.session, out: [sent.text] };
};

const checkPart = (session, inner) => {
  const { part, total, genesis, events, envelopes } = inner;
  if (!Array.isArray(envelopes) || envelopes.length > 0) {
    fail('pairing/envelopes');
  }
  const isCount = Number.isSafeInteger(total) && total >= 1 && total <= 16;
  if (!isCount || part !== session.parts.length) fail('pairing/part');
  const first = session.parts[0];
  if (first !== undefined && first.total !== total) fail('pairing/part');
  if ((part === 0) !== (genesis !== null)) fail('pairing/part');
  if (!Array.isArray(events) || events.length > PROOF_MAX_EVENTS) {
    fail('pairing/proof-size');
  }
  if (!isRandomId(inner.admission)) fail('pairing/admission');
};

const verifyResult = async (session, parts) => {
  const genesis = parts[0].genesis;
  const events = parts.flatMap((part) => part.events);
  const size = canonical({ genesis, events }, PROOF_MAX_BYTES).length;
  if (events.length > PROOF_MAX_EVENTS || size > PROOF_MAX_BYTES) {
    fail('pairing/proof-size');
  }
  const { state, ids, userId } = await replay(genesis, events);
  if (userId !== session.user) fail('pairing/user');
  const { deviceId } = session.own.descriptor;
  const isOwn = (event) =>
    event.action === 'admit' && event.payload.device.deviceId === deviceId;
  const index = events.findIndex(isOwn);
  if (index < 0) fail('pairing/not-admitted');
  const event = events[index];
  const isResume = session.mode === RESUME_MODE;
  const known = session.terms?.admission ?? event.payload.admission;
  if (event.payload.admission !== known) fail('pairing/admission');
  if (!isResume) {
    const { perms, history } = session.terms;
    const peer = peerRecord(session).deviceId;
    const isLast = index === events.length - 1;
    const isPlace =
      event.seq === session.seq + 1 && event.prev === session.head;
    if (!isLast || !isPlace || event.issuer !== peer) fail('pairing/event');
    const isTerms = event.payload.perms.join() === perms.join();
    if (!isTerms || event.payload.history !== history) fail('pairing/terms');
  }
  return {
    state,
    userId,
    eventId: ids[index],
    admission: known,
    genesis: canonicalText(genesis),
    events: events.map((record) => canonicalText(record)),
  };
};

const joinAdmitted = async (session, inner) => {
  const isResume = session.mode === RESUME_MODE;
  const ready = isResume ? 'authenticated' : 'confirmed';
  const isState = session.status === ready && (isResume || session.answered);
  if (!isState) fail('pairing/state');
  checkPart(session, inner);
  const parts = session.parts.concat(inner);
  if (parts.length < inner.total) {
    return { session: patch(session, { parts }), out: [] };
  }
  const admitted = await verifyResult(session, parts);
  const next = patch(session, { parts: [], admitted, status: 'admitted' });
  return { session: next, out: [] };
};

const ADMIN_INNER = new Map([
  ['proof', handleProof],
  ['approve', handleApprove],
]);

const JOIN_INNER = new Map([
  ['proof', handleProof],
  ['terms', joinTerms],
  ['approve', handleApprove],
  ['challenge', joinChallenge],
  ['admitted', joinAdmitted],
]);

const receiveSealed = async (session, wire) => {
  const opened = await openSealed(session, wire);
  const table = session.role === 'admin' ? ADMIN_INNER : JOIN_INNER;
  const handle = table.get(opened.inner.t);
  if (handle === undefined) fail('pairing/type');
  const isEarly = opened.inner.t !== 'proof' && !session.peerProof;
  if (isEarly) fail('pairing/state');
  return handle(opened.session, opened.inner);
};

const receiveCancel = (session) => {
  if (isAdmitted(session)) return { session, out: [] };
  return {
    session: ended(session, 'cancelled', 'pairing/cancelled').session,
    out: [],
  };
};

const PLAIN_ADMIN = new Map([
  ['commit', adminCommit],
  ['hello', adminHello],
  ['cancel', receiveCancel],
]);

const PLAIN_JOIN = new Map([
  ['offer', joinOffer],
  ['cancel', receiveCancel],
]);

const isExpired = (session, now) =>
  !isAdmitted(session) && !isTerminal(session.status) && now >= session.exp;

const receive = async (session, text, now = Date.now()) => {
  if (isTerminal(session.status)) {
    return { session, out: [], error: 'pairing/closed' };
  }
  if (isExpired(session, now)) return failed(session, 'pairing/expired');
  try {
    if (typeof text !== 'string') fail('pairing/message');
    const counted = account(session, text.length);
    const wire = readWire(text, session.id);
    if (wire.t === 'sealed') return await receiveSealed(counted, wire);
    const table = session.role === 'admin' ? PLAIN_ADMIN : PLAIN_JOIN;
    const handle = table.get(wire.t);
    if (handle === undefined) fail('pairing/type');
    return await handle(counted, wire);
  } catch (error) {
    return failed(session, error.code ?? 'pairing/invalid');
  }
};

const setTerms = async (session, choice, now = Date.now()) => {
  try {
    const isReady = ['authenticated', 'confirmed'].includes(session.status);
    if (session.role !== 'admin' || !isReady) fail('pairing/state');
    if (isExpired(session, now)) fail('pairing/expired');
    const perms = normalizePerms(choice.perms ?? session.terms.perms);
    const history = choice.history ?? session.terms.history;
    if (!HISTORIES.includes(history)) fail('pairing/history');
    const { admission } = session.terms;
    const isSame =
      history === session.terms.history &&
      perms.join() === session.terms.perms.join();
    if (isSame) return { session, out: [] };
    const next = patch(session, { status: 'authenticated' });
    return await sendTerms(next, { perms, history, admission });
  } catch (error) {
    return failed(session, error.code ?? 'pairing/invalid');
  }
};

const digitsOf = (text) => String(text).replace(/\s/g, '');

const checkHuman = (session, entry) => {
  const { sas, fingerprint } = entry;
  const expected = digitsOf(session.keys.sas);
  const isSas = sas !== undefined && digitsOf(sas) === expected;
  const peer = peerRecord(session).deviceId;
  const isPrint = session.method === 'fingerprint' && fingerprint === peer;
  if (sas !== undefined && !isSas) fail('pairing/sas');
  if (session.mode === SAS_MODE && !isSas && !isPrint) fail('pairing/sas');
};

const approve = async (session, entry, now = Date.now()) => {
  try {
    const { rev } = entry;
    const isReady = session.status === 'authenticated';
    if (!isReady || session.terms === null) fail('pairing/state');
    if (isExpired(session, now)) fail('pairing/expired');
    if (rev !== session.rev) fail('pairing/stale-rev');
    checkHuman(session, entry);
    const { name } = ROLES[session.role];
    const terms = await termsTranscript(session.base, session.terms, rev);
    const mac = await approveMac(session.keys[`mac${name}`], terms);
    let pop = null;
    if (session.role === 'join') {
      const { deviceId } = session.own.descriptor;
      const position = positionOf(session);
      const body = admitPopBody(position, session.terms.admission, deviceId);
      const signature = await sign(
        session.own.signPrivate,
        'admit-pop',
        body,
        1024,
      );
      pop = b64u(signature);
    }
    const sent = await sealOut(session, {
      t: 'approve',
      rev,
      mac: b64u(mac),
      pop,
    });
    const status = session.peerApproved === rev ? 'confirmed' : session.status;
    const next = patch(sent.session, { approved: rev, status });
    return { session: next, out: [sent.text] };
  } catch (error) {
    return failed(session, error.code ?? 'pairing/invalid');
  }
};

const checkCurrent = (session, state) => {
  const isAdmin = state.admin === session.own.descriptor.deviceId;
  if (!isAdmin || state.userId !== session.user) fail('pairing/stale-admin');
  const isHead = state.head === session.head;
  const isPlace = state.gen === session.gen && state.seq === session.seq;
  if (!isHead || !isPlace) fail('pairing/stale-head');
  const entry = state.devices.get(session.own.descriptor.deviceId);
  if (entry === undefined) fail('pairing/stale-admin');
};

const toRecord = (input, maxBytes) => {
  const isText = typeof input === 'string';
  return isText ? parseCanonical(input, maxBytes) : input;
};

const admit = async (session, options) => {
  const { current, ask, time, now = Date.now() } = options;
  try {
    if (session.role !== 'admin' || session.status !== 'confirmed') {
      fail('pairing/state');
    }
    if (isExpired(session, now)) fail('pairing/expired');
    const latest = await current();
    checkCurrent(session, latest.state);
    const channel = { session };
    const answer = async (challenge) => {
      const { enc, ct } = challenge;
      const inner = { t: 'challenge', enc: b64u(enc), ct: b64u(ct) };
      const sent = await sealOut(channel.session, inner);
      const reply = await ask(sent.text);
      const counted = account(sent.session, String(reply).length);
      const wire = readWire(reply, session.id);
      if (wire.t !== 'sealed') fail('pairing/type');
      const opened = await openSealed(counted, wire);
      if (opened.inner.t !== 'answer') fail('pairing/type');
      channel.session = opened.session;
      return unb64u(opened.inner.secret, 32);
    };
    const { terms } = session;
    const created = await createAdmit({
      state: latest.state,
      issuer: session.own.descriptor.deviceId,
      signPrivate: session.own.signPrivate,
      device: peerRecord(session),
      perms: terms.perms,
      history: terms.history,
      pop: session.pop,
      admission: terms.admission,
      answerEnc: answer,
      time,
    });
    const genesis = toRecord(latest.genesis, GENESIS_MAX_BYTES);
    const earlier = latest.events.map((e) => toRecord(e, EVENT_MAX_BYTES));
    const events = earlier.concat(created.record);
    const { id, user, head, gen, seq } = session;
    const deviceId = peerRecord(session).deviceId;
    const completion = {
      v: VERSION,
      id,
      user,
      deviceId,
      admission: terms.admission,
      head,
      gen,
      seq,
      genesis,
      events,
    };
    const size = canonical({ genesis, events }, PROOF_MAX_BYTES).length;
    if (events.length > PROOF_MAX_EVENTS || size > PROOF_MAX_BYTES) {
      fail('pairing/proof-size');
    }
    const sent = await sendParts(channel.session, completion);
    const next = patch(sent.session, { status: 'admitted', completion });
    const admission = {
      text: created.text,
      state: created.state,
      eventId: created.eventId,
      record: created.record,
    };
    return { session: next, out: sent.out, admission, completion };
  } catch (error) {
    return failed(session, error.code ?? 'pairing/invalid');
  }
};

const cancel = (session, reason = 'user') => {
  if (isAdmitted(session) || isTerminal(session.status)) {
    return { session, out: [] };
  }
  const next = ended(session, 'cancelled', 'pairing/cancelled').session;
  return { session: next, out: [cancelText(session, reason)] };
};

const expire = (session, now = Date.now()) => {
  if (!isExpired(session, now)) return session;
  return ended(session, 'expired', 'pairing/expired').session;
};

const ADVANCE = new Map([
  ['admitted', 'synchronizing'],
  ['synchronizing', 'ready'],
]);

const advance = (session, status) => {
  if (ADVANCE.get(session.status) !== status) fail('pairing/state');
  return patch(session, { status });
};

const review = (session) => {
  const peer = session.role === 'admin' ? session.hello : session.offer;
  const hasKeys = session.keys !== null;
  return {
    role: session.role,
    status: session.status,
    error: session.error,
    method: session.method,
    mode: session.mode,
    id: session.id,
    origin: session.origin,
    user: session.user === '' ? null : session.user,
    userRows: session.user === '' ? [] : fingerprintRows(session.user),
    sas: hasKeys ? session.keys.sas : null,
    self: reviewDevice(session.own.descriptor),
    peer: peer === null ? null : reviewDevice(peer.device),
    rev: session.rev,
    terms: session.terms,
    policy: session.policy,
    approved: session.approved === session.rev && session.rev > 0,
    peerApproved: session.peerApproved === session.rev && session.rev > 0,
  };
};

export {
  createAdminSession,
  createJoinSession,
  receive,
  setTerms,
  approve,
  admit,
  cancel,
  expire,
  advance,
  review,
};
