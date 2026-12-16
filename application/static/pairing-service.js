import { canonicalText, coded } from './canonical.js';
import { canonical } from './globalstorage.js';
import { isRandomId, isDeviceId, fingerprintRows } from './ids.js';
import { DEFAULT_TTL_MS, createInvitation } from './pairing-invitation.js';
import { codeTarget, parseCode } from './pairing-invitation.js';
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
} from './pairing-session.js';
import { createRequest, openRequest } from './pairing-forward.js';
import { readNotes } from './mesh-notes.js';
import { POLICIES, isTerminal } from './pairing.js';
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
const ASK_MS = 20000;
const TICK_MS = 1000;
const NOTES_MS = 30000;
const RETRY_GAP_MS = 1000;
const RETRY_KEEP = 64;
const MESH = 'mesh';
const SERVER = 'server';

const createPairingService = (options) => {
  const { identity, relay, journal, origin } = options;
  const { broadcast = () => {}, now = Date.now } = options;
  const { onEnrolled = async () => {}, send: meshSend = null } = options;
  const { onAdmitted = async () => {} } = options;
  const { merge = null } = options;
  const { ttl = DEFAULT_TTL_MS, askMs = ASK_MS } = options;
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

  const markerOf = (target, extra) => ({
    t: 'join',
    id: target.id,
    state: 'pending',
    user: target.session.user,
    origin: target.origin,
    policy: target.session.policy,
    method: target.method,
    exp: target.exp,
    at: now(),
    ...extra,
  });

  const mark = async (target) => {
    const known = target.session.user !== '';
    if (target.role !== 'join' || target.marked || !known) return;
    target.marked = true;
    const from = target.from;
    await journal.put(markerOf(target, { from }));
  };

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

  const tick = async (t = now()) => {
    if (isDone(flow)) {
      stopTimer();
      return;
    }
    const isExpired = expireFlow(flow, t);
    if (!isExpired) return;
    await relay.cancel({ id: flow.id }).catch(() => {});
    publish();
  };

  const startTimer = () => {
    if (timer !== null) return;
    timer = setInterval(() => tick().catch(() => {}), TICK_MS);
    timer.unref?.();
  };

  const members = () => identity.useMembership((store) => store);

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

  const persistAdmission = async (target, result, store) => {
    const { admission, completion } = result;
    const base = {
      t: 'admin',
      id: target.id,
      user: completion.user,
      deviceId: completion.deviceId,
      exp: target.exp,
      at: now(),
      completion,
    };
    await journal.put({ ...base, state: 'prepared' });
    const submitted = store.submit(admission.text, { local: true });
    const added = await submitted.catch(async (error) => {
      await journal.drop('admin', target.id);
      throw error;
    });
    const isKept = ['accepted', 'duplicate'].includes(added.status);
    if (!isKept) {
      await journal.drop('admin', target.id);
      throw coded('pairing/stale-head');
    }
    await journal.put({ ...base, state: 'committed' });
  };

  const askVia = (target) => (text) =>
    new Promise((resolve, reject) => {
      const pending = {};
      const clear = () => clearTimeout(pending.id);
      pending.id = setTimeout(() => {
        target.waiter = null;
        reject(coded('pairing/timeout'));
      }, askMs);
      target.waiter = {
        resolve: (reply) => {
          clear();
          resolve(reply);
        },
      };
      sendOn(target, [text]).catch((error) => {
        clear();
        target.waiter = null;
        reject(error);
      });
    });

  const commitAdmission = async (target) => {
    const store = await members();
    const published = await identity.api.identity();
    const current = async () => {
      const status = await store.status();
      const events = await store.historyTo(status.head);
      return { state: status.state, genesis: published.genesis, events };
    };
    const t = now();
    const ask = askVia(target);
    const result = await admit(target.session, {
      current,
      ask,
      time: t,
      now: t,
    });
    target.session = result.session;
    if (result.error) {
      await sendOn(target, result.out).catch(() => {});
      publish();
      return;
    }
    try {
      await persistAdmission(target, result, store);
    } catch (error) {
      await failFlow(target, error);
      return;
    }
    if (target.transport.kind === SERVER) {
      await relay.confirm({ id: target.id }).catch(() => {});
    }
    const admitted = { deviceId: result.completion.deviceId };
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
    } else if (target.role === 'join') {
      await mark(target);
    }
    if (target.resuming && target.session.status === 'admitted') {
      target.session = advance(target.session, 'synchronizing');
      target.session = advance(target.session, 'ready');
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
      const { state } = await (await members()).status();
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

  const proofOwn = (admitted, descriptor) => {
    const body = { ...descriptor };
    delete body.sig;
    const entry = admitted.state.devices.get(descriptor.deviceId);
    if (entry === undefined) throw coded('enroll/not-member');
    if (canonicalText(entry.descriptor) !== canonicalText(body)) {
      throw coded('enroll/descriptor');
    }
  };

  const keepOrDrop = async (id, error) => {
    const code = error?.code ?? '';
    if (code.startsWith('enroll/')) await journal.drop('join', id);
  };

  const completeEnrollment = async (record) => {
    const { genesis, events, policy, id } = record;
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
        genesis,
        events,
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
    const done = { ...record, state: 'done', genesis: '', events: [] };
    await journal.put({ ...done, at: now() });
  };

  async function finishEnrollment(target) {
    const { admitted } = target.session;
    const { descriptor } = await deviceOf();
    try {
      proofOwn(admitted, descriptor);
      const marker = await journal.get('join', target.id);
      const { genesis, events } = admitted;
      const base = marker ?? markerOf(target, { from: target.from });
      const record = {
        ...base,
        user: admitted.userId,
        state: 'received',
        genesis,
        events,
        at: now(),
      };
      await journal.put(record);
      await completeEnrollment(record);
    } catch (error) {
      await keepOrDrop(target.id, error);
      await failFlow(target, error);
      return;
    }
    target.session = advance(target.session, 'synchronizing');
    target.session = advance(target.session, 'ready');
    target.enrolled = { userId: admitted.userId };
    target.marked = false;
    publish();
    await onEnrolled(target.enrolled);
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
    waiter: null,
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
    const entry = state.devices.get(adminId);
    const created = await reserve(invite, withCode, now());
    const transport = { kind: SERVER };
    const target = baseFlow('relay', invite, transport, {
      invite,
      status: 'created',
      error: '',
      admin: entry.descriptor,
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
    const store = await members();
    const { state } = await store.status();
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
    const store = await members();
    const { state } = await store.status();
    if (state.devices.size > 1) throw coded('pairing/multi-device');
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
      marked: false,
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
    const { id, from, mergeReview: review } = target;
    const { user: to, terms } = session;
    if (target.resuming) {
      const { deviceId } = (await deviceOf()).published;
      await merge.verify({ id, from, to, deviceId });
      return true;
    }
    try {
      await merge.stage({ id, to, review, perms: terms.perms, addresses });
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
      await sendOn(target, result.out).catch(() => {});
      await afterStep(target);
    });
    return view();
  };

  const termsFlow = async (args = {}) => {
    const target = requireFlow('admin');
    const choice = { perms: args.perms, history: args.history };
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

  const resume = async (args = {}) => {
    const { id } = args;
    if (!isRandomId(id)) throw coded('pairing/id');
    idle();
    const record = await journal.get('admin', id);
    if (record === null || record.state !== 'committed') {
      throw coded('pairing/unknown');
    }
    const dev = await deviceOf();
    const t = now();
    const { completion } = record;
    const created = createInvitation({
      method: 'code',
      user: completion.user,
      admin: dev.published.deviceId,
      head: completion.head,
      origin,
      ttl,
      now: t,
      id,
    });
    const { descriptor, signPrivate, encKeys } = dev;
    const input = { invite: created, descriptor, signPrivate, encKeys };
    const session = await createAdminSession({ ...input, completion, now: t });
    const server = await relay.create({
      id,
      method: 'code',
      ttl: created.exp - t,
    });
    const transport = { kind: SERVER };
    const target = baseFlow('admin', created, transport, { session });
    target.material = materialOf(created, server.code);
    target.resuming = true;
    return begin(target);
  };

  const resumeJoin = async (args = {}) => {
    const { id } = args;
    if (!isRandomId(id)) throw coded('pairing/id');
    idle();
    const marker = await journal.get('join', id);
    if (marker === null || marker.state !== 'pending') {
      throw coded('pairing/unknown');
    }
    const dev = await deviceOf();
    if (marker.policy === 'merge') {
      if (!merge) throw coded('pairing/merge-unavailable');
      await merge.verify({
        id,
        from: marker.from,
        to: marker.user,
        deviceId: dev.published.deviceId,
      });
    }
    const code = parseCode(String(args.code ?? ''));
    const joined = await relay.join({ code });
    if (joined.id !== id) throw coded('pairing/id');
    const target = codeTarget({ origin: marker.origin });
    const input = {
      target,
      descriptor: dev.descriptor,
      signPrivate: dev.signPrivate,
      encKeys: dev.encKeys,
      policy: marker.policy,
      resume: { user: marker.user },
      id,
      now: now(),
    };
    const made = await createJoinSession(input);
    const fields = {
      id,
      method: 'code',
      origin: marker.origin,
      exp: made.session.exp,
    };
    const next = baseFlow(
      'join',
      fields,
      { kind: SERVER },
      {
        session: made.session,
        from: marker.from,
        marked: true,
        resuming: true,
      },
    );
    flow = next;
    startTimer();
    await sendOn(next, made.out);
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
    if (target.waiter !== null) {
      const { waiter } = target;
      target.waiter = null;
      return void waiter.resolve(text);
    }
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
    const isAdmitted = ['admitted', 'synchronizing', 'ready'].includes(
      target.session.status,
    );
    if (isAdmitted) return;
    const next = cancel(target.session, 'error');
    target.session = next.session;
    publish();
  };

  const openForwarded = async (from, id, text) => {
    idle();
    const dev = await deviceOf();
    const store = await members();
    const { state } = await store.status();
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

  const finalizeAdmin = async (store, record) => {
    const text = canonicalText(record.completion.events.at(-1));
    try {
      const added = await store.submit(text, { local: true });
      const isKept = ['accepted', 'duplicate'].includes(added.status);
      if (!isKept) throw coded('pairing/stale-head');
      await journal.put({ ...record, state: 'committed' });
    } catch {
      await journal.drop('admin', record.id);
    }
  };

  const recover = async () => {
    await identity.start();
    const published = await identity.api.identity();
    if (published === null) return;
    const store = await members().catch(() => null);
    const t = now();
    for (const entry of await journal.entries()) {
      const record = await journal.get(entry.kind, entry.id);
      if (record === null || isStale(record, t)) {
        await journal.drop(entry.kind, entry.id);
        continue;
      }
      if (record.t === 'admin' && record.state === 'prepared' && store) {
        await finalizeAdmin(store, record);
      } else if (record.t === 'join' && record.state === 'received') {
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
    resume,
    resumeJoin,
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
