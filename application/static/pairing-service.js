import { coded } from './canonical.js';
import { canonical } from './globalstorage.js';
import { isRandomId, isDeviceId, fingerprintRows } from './ids.js';
import { DEFAULT_TTL_MS, createInvitation } from './pairing-invitation.js';
import { codeTarget } from './pairing-invitation.js';
import {
  createAdminSession,
  createJoinSession,
  receive,
  setTerms,
  approve,
  admit,
  cancel,
  expire,
  advance,
  checkAdmission,
} from './pairing-session.js';
import { createRequest, openRequest } from './pairing-forward.js';
import { readNotes } from './mesh-notes.js';
import { POLICIES, isTerminal } from './pairing.js';
import { deviceOf as entryOf } from './account-list.js';
import { isStale } from './pairing-journal.js';
import {
  isDone,
  flowView,
  offerText,
  readOffer,
  targetOf,
  materialOf,
} from './pairing-view.js';
import { queueLock } from './queue-lock.js';

const METHODS = ['qr', 'link', 'code'];
const TICK_MS = 1000;
const NOTES_MS = 30000;
const RETRY_GAP_MS = 1000;
const RETRY_KEEP = 64;
const MESH = 'mesh';
const SERVER = 'server';
const REFUSED = [
  'pairing/user',
  'pairing/terms',
  'pairing/descriptor',
  'pairing/event',
  'pairing/head',
];

const createPairingService = (options) => {
  const { identity, relay, journal, origin } = options;
  const { broadcast = () => {}, now = Date.now } = options;
  const { onEnrolled = async () => {}, send: meshSend = null } = options;
  const { onAdmitted = async () => {} } = options;
  const { merge = null } = options;
  const { ttl = DEFAULT_TTL_MS, writer = null, readList = null } = options;
  let flow = null;
  let incoming = null;
  let reported = { at: 0, devices: [], notes: [], noted: 0 };
  let reporter = null;
  let lapse = null;
  const retried = new Map();
  let timer = null;
  let inviting = false;

  const peerList = (t) => {
    const isFresh = t - reported.at < 60000;
    return isFresh ? reported.devices : [];
  };

  const noteList = (t) => {
    const isFresh = t - reported.noted < NOTES_MS;
    return isFresh ? reported.notes : [];
  };

  const view = () => ({
    flow: flow === null ? null : flowView(flow),
    incoming,
    peers: peerList(now()).map((peer) => ({
      ...peer,
      fingerprint: fingerprintRows(peer.deviceId),
    })),
    notes: noteList(now()),
  });

  const publish = () => broadcast('link/state', view());

  const stopTimer = () => {
    clearInterval(timer);
    timer = null;
    clearTimeout(lapse);
    lapse = null;
  };

  const joinRecord = (target, state, extra) => ({
    t: 'join',
    id: target.id,
    state,
    user: target.session.user,
    admin: target.session.offer.device.deviceId,
    kind: target.session.terms.kind,
    from: target.from,
    origin: target.origin,
    policy: target.session.policy,
    exp: target.exp,
    at: now(),
    ...extra,
  });

  const expireFlow = (target, t) => {
    if (target.role === 'relay') {
      const isLive = t < target.exp || target.status === 'forwarded';
      if (isLive) return false;
      target.status = 'expired';
      return true;
    }
    const next = expire(target.session, t);
    if (next === target.session) return false;
    target.session = next;
    return true;
  };

  const isWaiting = (target) =>
    target.role === 'join' && target.session.status === 'confirmed';

  const tick = async (t = now()) => {
    if (isDone(flow)) {
      stopTimer();
      return;
    }
    const target = flow;
    const isLate = isWaiting(target) && t >= target.exp;
    if (isLate && target.settling) return;
    if (isLate) {
      target.settling = true;
      const isSettled = await target.queue(() => settle(target));
      if (isSettled || flow !== target) return;
    }
    const isExpired = expireFlow(target, t);
    if (!isExpired) return;
    await relay.cancel({ id: flow.id }).catch(() => {});
    publish();
  };

  const startTimer = () => {
    if (timer !== null) return;
    timer = setInterval(() => tick().catch(() => {}), TICK_MS);
    timer.unref?.();
  };

  const accountState = () => identity.useAccount((store) => store.state());

  const presentOf = (state) =>
    state.devices.filter((device) => device.removed === 0);

  const deviceOf = async () => {
    const published = await identity.api.identity();
    if (published === null) throw coded('identity/off');
    const keys = await identity.use((found) => found);
    const encKeys = { privateKey: keys.encPrivate, publicKey: keys.encPublic };
    const { descriptor } = published;
    return { published, descriptor, signPrivate: keys.signPrivate, encKeys };
  };

  const sendOn = async (target, texts) => {
    const { transport } = target;
    for (const text of texts) {
      if (transport.kind === SERVER) {
        const seq = ++target.sent;
        await relay.exchange({ id: target.id, seq, text });
      } else {
        const { device } = transport;
        meshSend({ device, kind: 'message', id: target.id, text });
      }
    }
  };

  const closeRemote = async (target) => {
    if (target.transport.kind === SERVER) {
      await relay.cancel({ id: target.id }).catch(() => {});
    } else {
      const { device } = target.transport;
      meshSend({ device, kind: 'closed', id: target.id, text: '' });
    }
  };

  const failFlow = async (target, error) => {
    const code = error?.code ?? error?.message ?? 'pairing/error';
    target.notice = code;
    if (target.role === 'relay') {
      target.status = 'failed';
      target.error = code;
    } else {
      const next = cancel(target.session, 'error');
      const isEnded = isTerminal(next.session.status);
      const failed = { ...next.session, status: 'failed', error: code };
      target.session = isEnded ? next.session : failed;
    }
    await closeRemote(target);
    publish();
  };

  const addOn = async (args) => {
    if (writer === null) throw coded('pairing/writer');
    const { eventId } = await writer.add(args);
    const { head, seq } = await accountState();
    return { eventId, head, seq };
  };

  const commitAdmission = async (target) => {
    const t = now();
    const result = await admit(target.session, { add: addOn, now: t });
    target.session = result.session;
    if (result.error) {
      await sendOn(target, result.out).catch(() => {});
      publish();
      return;
    }
    if (target.transport.kind === SERVER) {
      await relay.confirm({ id: target.id }).catch(() => {});
    }
    const admitted = { deviceId: result.admitted.deviceId };
    await (async () => onAdmitted(admitted))().catch(() => {});
    target.session = advance(target.session, 'synchronizing');
    target.session = advance(target.session, 'ready');
    publish();
    try {
      await sendOn(target, result.out);
    } catch {
      target.notice = 'pairing/send-failed';
      publish();
    }
  };

  const afterStep = async (target) => {
    const { session } = target;
    if (target.role === 'admin' && session.status === 'confirmed') {
      await commitAdmission(target);
    } else if (target.role === 'join' && session.status === 'admitted') {
      await finishEnrollment(target);
    }
    if (isTerminal(target.session.status)) {
      await closeRemote(target);
    }
    publish();
  };

  const selectCode = (target) => {
    if (!target.useCode) return false;
    target.useCode = false;
    target.method = 'code';
    target.invite = { ...target.invite, method: 'code', secret: null };
    return true;
  };

  const step = async (target, text) => {
    if (flow !== target || isDone(target)) return;
    if (selectCode(target)) {
      const before = target.session;
      const dev = await deviceOf();
      const state = await accountState();
      const session = await createAdminSession({
        ...dev,
        invite: target.invite,
        state,
        now: now(),
      });
      if (flow !== target || target.session !== before) return;
      target.session = session;
    }
    const result = await receive(target.session, text, now());
    target.session = result.session;
    await sendOn(target, result.out).catch(() => {});
    await afterStep(target);
  };

  const keepOrDrop = async (id, error) => {
    const code = error?.code ?? '';
    const isFinal = code.startsWith('enroll/') || REFUSED.includes(code);
    if (isFinal) await journal.drop('join', id);
  };

  const resultOf = (record) => {
    if (record.state !== 'received') return {};
    const { eventId, head, seq } = record;
    return { eventId, head, seq };
  };

  const completeEnrollment = async (record) => {
    const { user, kind, admin, policy, id } = record;
    if (readList === null) throw coded('pairing/reader');
    const { descriptor } = await deviceOf();
    const { texts, periods } = await readList(user);
    const result = resultOf(record);
    const expect = { user, descriptor, kind, admin, result };
    await checkAdmission({ texts, periods, ...expect });
    if (policy === 'merge') {
      if (!merge) throw coded('pairing/merge-unavailable');
      const own = await identity.api.identity();
      await merge.verify({
        id,
        from: record.from,
        to: record.user,
        deviceId: own?.deviceId,
      });
    }
    try {
      await identity.enroll({
        genesis: texts[0],
        events: texts.slice(1),
        periods: periods.slice(1),
        policy,
        id,
        expected: record.from,
        destination: record.user,
      });
    } catch (error) {
      const own = await identity.api.identity();
      if (
        own?.enrolled?.id !== id ||
        own.enrolled.from !== record.from ||
        own.enrolled.policy !== policy ||
        own.userId !== record.user
      ) {
        throw error;
      }
    }
    await journal.put({ ...record, state: 'done', at: now() });
  };

  const enrolledFlow = async (target) => {
    target.session = advance(target.session, 'synchronizing');
    target.session = advance(target.session, 'ready');
    target.enrolled = { userId: target.session.user };
    publish();
    await onEnrolled(target.enrolled);
  };

  async function finishEnrollment(target) {
    const { admitted } = target.session;
    try {
      const approved = await journal.get('join', target.id);
      const base = approved ?? joinRecord(target, 'approved');
      const record = { ...base, ...admitted, state: 'received', at: now() };
      await journal.put(record);
      await completeEnrollment(record);
    } catch (error) {
      await keepOrDrop(target.id, error);
      await failFlow(target, error);
      return;
    }
    await enrolledFlow(target);
  }

  async function settle(target) {
    if (flow !== target || !isWaiting(target)) return false;
    try {
      const record = await journal.get('join', target.id);
      if (record === null) return false;
      await completeEnrollment(record);
    } catch (error) {
      await keepOrDrop(target.id, error).catch(() => {});
      return false;
    }
    target.session = advance(target.session, 'admitted');
    await enrolledFlow(target);
    return true;
  }

  const idle = () => {
    if (inviting || !isDone(flow)) throw coded('pairing/busy');
    stopTimer();
  };

  const baseFlow = (role, invite, transport, extra = {}) => ({
    role,
    id: invite.id,
    method: invite.method,
    origin: invite.origin,
    exp: invite.exp,
    transport,
    queue: queueLock(),
    sent: 0,
    notice: '',
    enrolled: null,
    material: null,
    ...extra,
  });

  const begin = (next) => {
    flow = next;
    startTimer();
    publish();
    return view();
  };

  const reserve = (invite, withCode, t) => {
    const { id, method, exp } = invite;
    const fallback = withCode ? { withCode } : {};
    return relay.create({ id, method, ttl: exp - t, ...fallback });
  };

  const startAdmin = async (invite, request) => {
    const { dev, state, transport, withCode } = request;
    const { descriptor, signPrivate, encKeys } = dev;
    const t = now();
    const input = { invite, state, descriptor, signPrivate, encKeys, now: t };
    const session = await createAdminSession(input);
    let code = null;
    if (transport.kind === SERVER) {
      const created = await reserve(invite, withCode, t);
      code = created.code;
    }
    const target = baseFlow('admin', invite, transport, { session, invite });
    target.withCode = withCode && code !== null;
    target.material = materialOf(invite, code);
    if (transport.kind === MESH) {
      const { device } = transport;
      meshSend({
        device,
        kind: 'offer',
        id: invite.id,
        text: offerText(target),
      });
    }
    return begin(target);
  };

  const startRelay = async (invite, request) => {
    const { dev, state, withCode } = request;
    const adminId = state.admin;
    const isReachable = peerList(now()).some((p) => p.deviceId === adminId);
    if (!isReachable || meshSend === null) {
      throw coded('pairing/admin-unreachable');
    }
    const created = await reserve(invite, withCode, now());
    const transport = { kind: SERVER };
    const target = baseFlow('relay', invite, transport, {
      invite,
      status: 'created',
      error: '',
      admin: entryOf(state, adminId),
      adminLeg: { kind: MESH, device: adminId },
      first: false,
      via: dev.published.deviceId,
      dev,
    });
    target.withCode = withCode && created.code !== null;
    target.material = materialOf(invite, created.code);
    return begin(target);
  };

  const issueInvite = async (args) => {
    const { method, transport: kind = SERVER, device = '' } = args;
    const withCode =
      args.withCode === true && method === 'link' && kind === SERVER;
    if (!METHODS.includes(method)) throw coded('pairing/method');
    const dev = await deviceOf();
    const state = await accountState();
    const isAdmin = state.admin === dev.published.deviceId;
    const isMesh = kind === MESH;
    const isListed = peerList(now()).some((peer) => peer.deviceId === device);
    if (isMesh && (method !== 'code' || !isAdmin || meshSend === null)) {
      throw coded('pairing/mesh');
    }
    if (isMesh && !isListed) throw coded('pairing/peer-unreachable');
    const input = {
      method,
      user: state.userId,
      admin: state.admin,
      head: state.head,
      origin,
      ttl: args.ttl ?? ttl,
      now: now(),
    };
    const created = createInvitation(input);
    const transport = isMesh ? { kind: MESH, device } : { kind: SERVER };
    const request = { dev, state, transport, withCode };
    if (isAdmin) return startAdmin(created, request);
    return startRelay(created, request);
  };

  const invite = async (args = {}) => {
    idle();
    inviting = true;
    try {
      return await issueInvite(args);
    } finally {
      inviting = false;
    }
  };

  const singleOwner = async () => {
    const state = await accountState();
    if (presentOf(state).length > 1) throw coded('pairing/multi-device');
  };

  const policyOf = (args) => {
    if (!POLICIES.includes(args?.policy)) throw coded('pairing/policy');
    return args.policy;
  };

  const inspectMerge = async (policy, device, addresses) => {
    if (policy !== 'merge') return null;
    if (!merge) throw coded('pairing/merge-unavailable');
    const review = await merge.inspect(addresses);
    const { userId, deviceId } = device.published;
    if (review.from !== userId || review.deviceId !== deviceId) {
      throw coded('pairing/merge-changed');
    }
    return review;
  };

  const startJoin = async (request) => {
    const {
      dev,
      policy,
      target,
      invite: given,
      id,
      transport,
      mergeReview,
    } = request;
    const t = now();
    const input = {
      target: given ?? target,
      descriptor: dev.descriptor,
      signPrivate: dev.signPrivate,
      encKeys: dev.encKeys,
      policy,
      now: t,
    };
    if (given === undefined) input.id = id;
    const made = await createJoinSession(input);
    const exp = made.session.exp;
    const fields = { id, method: made.session.method, origin, exp };
    const next = baseFlow('join', fields, transport, {
      session: made.session,
      from: dev.published.userId,
      mergeReview,
    });
    flow = next;
    startTimer();
    await sendOn(next, made.out).catch(async (error) => {
      await failFlow(next, error);
      throw error;
    });
    publish();
    return view();
  };

  const join = async (args = {}) => {
    const policy = policyOf(args);
    idle();
    const dev = await deviceOf();
    await singleOwner();
    const mergeReview = await inspectMerge(policy, dev, args.addresses);
    const t = now();
    const found = targetOf(args, origin, t);
    if (found.invite?.user === dev.published.userId) {
      throw coded('pairing/same-user');
    }
    const lookup = found.invite
      ? { id: found.invite.id }
      : { code: found.code };
    const joined = await relay.join(lookup);
    const id = found.invite ? found.invite.id : joined.id;
    const transport = { kind: SERVER };
    const request = { dev, policy, id, transport, mergeReview, ...found };
    return startJoin(request);
  };

  const acceptOffer = async (args = {}) => {
    const policy = policyOf(args);
    if (incoming === null) throw coded('pairing/offer');
    idle();
    const dev = await deviceOf();
    await singleOwner();
    const mergeReview = await inspectMerge(policy, dev, args.addresses);
    const { id, from, exp } = incoming;
    if (exp <= now()) throw coded('pairing/expired');
    incoming = null;
    const transport = { kind: MESH, device: from };
    const target = codeTarget({ origin });
    return startJoin({ dev, policy, id, transport, target, mergeReview });
  };

  const declineOffer = async () => {
    if (incoming === null) return view();
    const { id, from } = incoming;
    incoming = null;
    meshSend?.({ device: from, kind: 'closed', id, text: '' });
    publish();
    return view();
  };

  const requireFlow = (role) => {
    if (flow === null || (role && flow.role !== role)) {
      throw coded('pairing/none');
    }
    return flow;
  };

  const stageMerge = async (target, session, addresses) => {
    const { id, mergeReview: review } = target;
    const { user: to, terms } = session;
    try {
      await merge.stage({ id, to, review, kind: terms.kind, addresses });
      return true;
    } catch (error) {
      if (error?.code !== 'pairing/merge-changed') throw error;
      const current = await merge.inspect(addresses);
      if (
        current.from !== review.from ||
        current.deviceId !== review.deviceId ||
        current.head !== review.head ||
        canonical(current) === canonical(review)
      ) {
        throw error;
      }
      target.mergeReview = current;
      target.mergeRevision = (target.mergeRevision ?? 0) + 1;
      target.notice = 'pairing/merge-updated';
      publish();
      return false;
    }
  };

  const approveFlow = async (args = {}) => {
    const target = requireFlow();
    if (target.role === 'relay') throw coded('pairing/none');
    const { rev, sas, fingerprint, addresses, mergeRevision = 0 } = args;
    const entry = { rev };
    if (sas !== undefined) entry.sas = sas;
    if (fingerprint !== undefined) entry.fingerprint = fingerprint;
    await target.queue(async () => {
      if (mergeRevision !== (target.mergeRevision ?? 0)) return;
      const result = await approve(target.session, entry, now());
      const { session } = result;
      if (
        target.role === 'join' &&
        session.policy === 'merge' &&
        !isTerminal(session.status) &&
        result.out.length > 0 &&
        session.approved === rev
      ) {
        if (!merge) throw coded('pairing/merge-unavailable');
        const staged = await stageMerge(target, session, addresses);
        if (!staged) return;
        if (target.notice === 'pairing/merge-updated') target.notice = '';
      }
      target.session = result.session;
      const isApproved = session.approved === rev && result.out.length > 0;
      if (target.role === 'join' && isApproved) {
        await journal.put(joinRecord(target, 'approved'));
      }
      await sendOn(target, result.out).catch(() => {});
      await afterStep(target);
    });
    return view();
  };

  const termsFlow = async (args = {}) => {
    const target = requireFlow('admin');
    const choice = { kind: args.kind };
    await target.queue(async () => {
      const result = await setTerms(target.session, choice, now());
      target.session = result.session;
      await sendOn(target, result.out).catch(() => {});
      await afterStep(target);
    });
    return view();
  };

  const cancelFlow = async () => {
    const target = flow;
    if (isDone(target)) return view();
    if (target.role === 'relay') {
      target.status = 'cancelled';
      await closeRemote(target);
      await closeRemote({ ...target, transport: target.adminLeg });
      publish();
      return view();
    }
    const result = cancel(target.session, 'user');
    target.session = result.session;
    await sendOn(target, result.out).catch(() => {});
    if (result.session !== undefined && isTerminal(target.session.status)) {
      await closeRemote(target);
    }
    publish();
    return view();
  };

  const dismiss = async () => {
    if (!isDone(flow)) throw coded('pairing/busy');
    flow = null;
    stopTimer();
    publish();
    return view();
  };

  const forwardFirst = async (target, text) => {
    if (flow !== target || isDone(target)) return;
    selectCode(target);
    const { invite: given, via, dev, admin } = target;
    const { signPrivate } = dev;
    const request = await createRequest({
      invite: given,
      first: text,
      via,
      signPrivate,
      admin,
      now: now(),
    });
    if (flow !== target || isDone(target)) return;
    meshSend({
      device: target.adminLeg.device,
      kind: 'request',
      id: target.id,
      text: request,
    });
    target.first = true;
    target.status = 'forwarded';
  };

  const relayStep = async (target, text, from) => {
    const fromJoiner = from === SERVER;
    if (fromJoiner && !target.first) {
      await forwardFirst(target, text);
    } else if (fromJoiner) {
      const { device } = target.adminLeg;
      meshSend({ device, kind: 'message', id: target.id, text });
    } else {
      await sendOn(target, [text]);
    }
    publish();
  };

  const onMessage = (id, text, via) => {
    const target = flow;
    if (target === null || target.id !== id || isDone(target)) return;
    if (target.role === 'relay') {
      const isAdmin =
        via.kind === MESH && via.device === target.adminLeg.device;
      const from = isAdmin ? MESH : SERVER;
      if (via.kind === MESH && !isAdmin) return;
      return void target.queue(() => relayStep(target, text, from));
    }
    const { transport } = target;
    if (via.kind !== transport.kind) return;
    if (via.kind === MESH && via.device !== transport.device) return;
    target
      .queue(() => step(target, text))
      .catch((error) => failFlow(target, error));
  };

  const onClosed = async (id) => {
    const target = flow;
    if (target === null || target.id !== id || isDone(target)) return;
    if (target.role === 'relay') {
      target.status = 'cancelled';
      publish();
      return;
    }
    await target.queue(async () => {
      const { status } = target.session;
      const isAdmitted = ['admitted', 'synchronizing', 'ready'].includes(
        status,
      );
      if (isAdmitted) return;
      const isSettled = await settle(target);
      if (isSettled) return;
      const next = cancel(target.session, 'error');
      target.session = next.session;
      publish();
    });
  };

  const openForwarded = async (from, id, text) => {
    idle();
    const dev = await deviceOf();
    const state = await accountState();
    const opened = await openRequest({
      text,
      state,
      encKeys: dev.encKeys,
      descriptor: dev.descriptor,
      signPrivate: dev.signPrivate,
      now: now(),
    });
    if (opened.via !== from || opened.session.id !== id) {
      throw coded('pairing/forward');
    }
    const transport = { kind: MESH, device: from, tunnel: true };
    const fields = {
      id,
      method: opened.session.method,
      origin,
      exp: opened.session.exp,
    };
    const target = baseFlow('admin', fields, transport, {
      session: opened.session,
      invite: null,
    });
    flow = target;
    startTimer();
    await sendOn(target, opened.out).catch(() => {});
    publish();
  };

  const inbound = async (args = {}) => {
    const { from, kind, id, text = '' } = args;
    if (!isDeviceId(from) || !isRandomId(id)) throw coded('pairing/inbound');
    const via = { kind: MESH, device: from };
    if (kind === 'message') return void onMessage(id, text, via);
    if (kind === 'closed') {
      if (incoming?.id === id) incoming = null;
      await onClosed(id);
      return void publish();
    }
    if (kind === 'offer') {
      const offer = readOffer(text, origin, now());
      const isBusy = !isDone(flow) || incoming !== null;
      if (isBusy) {
        meshSend?.({ device: from, kind: 'closed', id, text: '' });
        return;
      }
      incoming = { id: offer.id, from, origin: offer.origin, exp: offer.exp };
      return void publish();
    }
    if (kind === 'request') {
      try {
        await openForwarded(from, id, text);
      } catch (error) {
        meshSend?.({ device: from, kind: 'closed', id, text: '' });
        throw error;
      }
      return;
    }
    throw coded('pairing/inbound');
  };

  const forgetNotes = () => {
    clearTimeout(lapse);
    lapse = null;
    if (reported.notes.length === 0) return;
    reported = { ...reported, notes: [] };
    publish();
  };

  const follow = (client) => {
    if (reporter?.client === client) return;
    if (reporter) reporter.client.off?.('close', reporter.gone);
    reporter = null;
    if (client === null) return;
    const gone = () => {
      client.off?.('close', gone);
      if (reporter?.client !== client) return;
      reporter = null;
      forgetNotes();
    };
    reporter = { client, gone };
    client.on('close', gone);
  };

  const peers = async (args = {}, context = null) => {
    const list = Array.isArray(args.devices) ? args.devices : [];
    const devices = list
      .filter((peer) => isDeviceId(peer?.deviceId))
      .slice(0, 16)
      .map((peer) => ({
        deviceId: peer.deviceId,
        name: String(peer.name ?? '').slice(0, 64),
        userId: typeof peer.userId === 'string' ? peer.userId : '',
      }));
    const notes = readNotes(args.notes);
    const client = context?.client;
    reported = { at: now(), devices, notes, noted: now() };
    follow(typeof client?.on === 'function' ? client : null);
    clearTimeout(lapse);
    lapse = notes.length > 0 ? setTimeout(forgetNotes, NOTES_MS) : null;
    publish();
    return { count: devices.length };
  };

  const retryLink = async (args) => {
    const device = args?.device;
    if (!isDeviceId(device)) return { sent: false };
    const t = now();
    for (const [known, at] of retried) {
      if (t - at >= RETRY_GAP_MS) retried.delete(known);
    }
    if (retried.has(device) || retried.size >= RETRY_KEEP) {
      return { sent: false };
    }
    retried.set(device, t);
    broadcast('link/retry', { device });
    return { sent: true };
  };

  const recover = async () => {
    await identity.start();
    const published = await identity.api.identity();
    if (published === null) return;
    const t = now();
    for (const entry of await journal.entries()) {
      const record = await journal.get(entry.kind, entry.id);
      if (record === null || isStale(record, t)) {
        await journal.drop(entry.kind, entry.id);
        continue;
      }
      if (record.state !== 'done') {
        try {
          await completeEnrollment(record);
          if (published.userId !== record.user) {
            await onEnrolled({ userId: record.user });
          }
        } catch (error) {
          await keepOrDrop(record.id, error);
        }
      }
    }
    const entries = await journal.entries();
    const joins = entries.filter(({ kind }) => kind === 'join');
    const kept = new Set(joins.map(({ id }) => id));
    if (flow !== null) kept.add(flow.id);
    await merge?.sweep(kept);
  };

  const api = {
    state: async () => view(),
    mergePreview: async ({ addresses } = {}) =>
      merge ? (await merge.inspect(addresses)).counts : null,
    mergeStatus: async () => (merge ? merge.state() : { state: 'none' }),
    invite,
    join,
    acceptOffer,
    declineOffer,
    approve: approveFlow,
    terms: termsFlow,
    cancel: cancelFlow,
    dismiss,
    peers,
    retryLink,
    inbound,
  };

  relay.on('message', ({ id, text }) => onMessage(id, text, { kind: SERVER }));
  relay.on('closed', ({ id }) => {
    onClosed(id).catch(() => {});
  });
  relay.on('joined', ({ id, method }) => {
    if (flow?.id === id && flow.withCode && method === 'code') {
      flow.useCode = true;
    }
    publish();
  });

  return { api, view, tick, recover, journal, stop: stopTimer };
};

export { createPairingService };
