import { Metacom, MetacomPeer } from './metacom.js';
import { Emitter } from './metautil.js';
import { protectionBoard } from './protection-board.js';
import { MAX_NOTES, readNote } from './mesh-notes.js';
import { createMirror } from './mesh-mirror.js';
import { isDeviceId, isUserId } from './ids.js';
import { SYNC_TEXT_MAX, LIMITS, LINK_LIMIT } from './mesh-rules.js';
import { meshScope, accountScope, admits, canConnect } from './mesh-rules.js';
import { planLinks, reasonOf, refusalOf } from './mesh-rules.js';
import { VERIFY_MS, createPeerVerifier } from './peer-session.js';
import { deviceCheck, handshakeIdentity } from './device-credential.js';
import { bindWorker } from './personal-mesh.js';
import { createPeerFileLink } from './peer-file-link.js';
import { CONTROL, createPeerTransferLink } from './peer-transfer-link.js';

const LOCK = 'xxii:mesh';
const RTC = 'metacom:rtc';
const MESH = 'xxii:mesh';
const LINK_UNITS = ['pairing', 'sync', 'peerfiles', CONTROL];
const SESSION_ROLES = { answerer: 'responder', offerer: 'initiator' };
const PAIRING_KINDS = ['offer', 'message', 'request', 'closed'];
const PAIRING_TEXT_MAX = 20000;
const CODE_MAX = 32;
const HANDSHAKE_MS = { answerer: 15000, offerer: 10000 };
const HOLD_MS = 5000;
const HOLD_LIMIT = 64;
const IDLE_MS = 60_000;
const SWEEP_MS = 15_000;
const KNOCK_MS = 30_000;
const LIST_PAGES = 4;
const LIST_LIMIT = 256;
const MEMBERS_LIMIT = 1024;
const RETRY_MS = 30_000;
const RETRY_MAX_MS = 600_000;

const isOnline = (entry) => entry.status !== 'offline';

const nextRetry = (previous, timing) =>
  previous > 0 ? Math.min(previous * 2, timing.retryMax) : timing.retry;

const isPairing = (message) =>
  PAIRING_KINDS.includes(message?.kind) &&
  typeof message.id === 'string' &&
  typeof message.text === 'string' &&
  message.text.length <= PAIRING_TEXT_MAX;

const isSync = (message) =>
  typeof message?.text === 'string' && message.text.length <= SYNC_TEXT_MAX;

const isCode = (code) =>
  typeof code === 'string' && code !== '' && code.length <= CODE_MAX;

const addListener = (emitter, name, listener) => {
  if (!emitter || emitter.listeners(name).includes(listener)) return;
  emitter.on(name, listener);
};

const once = (times, key) => {
  const now = Date.now();
  if (now - (times.get(key) ?? 0) < KNOCK_MS) return false;
  if (times.size >= HOLD_LIMIT) {
    for (const [name, time] of times) {
      if (now - time >= KNOCK_MS) times.delete(name);
    }
  }
  times.set(key, now);
  return true;
};

const coded = (code) => Object.assign(new Error(code), { code });

class PeerLink extends Emitter {
  #mesh = null;
  #peer;
  #closed = false;
  #failed = false;
  #entry = null;
  #verifier = null;
  #principal = null;
  #fileLink;
  #transfer;

  constructor(mesh, remote, { scope, reason, role, configuration, guest }) {
    super();
    this.#mesh = mesh;
    this.remote = remote;
    this.guest = guest;
    this.scope = scope;
    this.reason = reason;
    this.role = role;
    this.used = Date.now();
    this.connected = false;
    const entry = { protection: null, connected: false, kind: 'mesh' };
    this.#entry = mesh.board.track(`mesh:${remote}`, entry);
    this.#verifier = createPeerVerifier({
      deviceId: mesh.deviceId,
      remote,
      role: SESSION_ROLES[role],
      check: deviceCheck({
        remote,
        scope,
        accounts: (args) => mesh.accountState(args),
        admits: async (userId) => {
          const member = await mesh.memberOf(scope, userId);
          return admits(scope, mesh.local, userId, member);
        },
      }),
      report: (error) => this.emit('error', error),
      timeout: mesh.timing.verify,
    });
    const rtc = {
      localId: mesh.deviceId,
      peerId: remote,
      role,
      signaling: mesh.signaling(this),
      configuration,
      handshakeTimeout: HANDSHAKE_MS[role],
    };
    const protection = {
      session: 'required',
      identity: mesh.handshakeFor(scope),
      verify: (peer) => this.#verifier.verify(peer),
      protect: LINK_UNITS,
    };
    this.#open(rtc, protection);
  }

  #open(rtc, protection) {
    const host = this.role === 'answerer';
    if (host) {
      protection.requireKey = true;
      protection.names = [`rtc:${rtc.localId}`];
    }
    const peer = host
      ? new MetacomPeer({ rtc, protection })
      : Metacom.create(this.remote, { transport: 'webrtc', rtc, protection });
    this.#peer = peer;
    const link = {
      peer,
      principal: () => this.principal,
      browser: () => this.#mesh.browserConnection(),
    };
    this.#fileLink = createPeerFileLink(link);
    this.#transfer = createPeerTransferLink(link);
    this.#register('pairing', {
      deliver: (message) => this.#takePairing(message),
    });
    this.#register('sync', { deliver: (message) => this.#takeSync(message) });
    this.#register('peerfiles', { have: this.#fileLink.have });
    this.#register(CONTROL, this.#transfer.methods);
    peer.on(host ? 'connect' : 'open', () => this.#established());
    peer.on(host ? 'disconnect' : 'close', () => {
      this.#ended();
      this.#setConnected(false);
    });
    peer.on('protection', () => this.#paint());
    peer.on('error', (error) => this.#fail(error, this.protection?.endpoint));
    peer.open().catch((error) => this.emit('error', error));
  }

  get principal() {
    return this.#principal;
  }

  get protection() {
    if (this.role === 'answerer') return this.#peer.protection(this.remote);
    return this.#peer.protection;
  }

  get isOwn() {
    const { principal } = this;
    return principal !== null && principal.userId === this.#mesh.local?.userId;
  }

  retag({ scope, reason }) {
    this.scope = scope;
    this.reason = reason;
  }

  #paint() {
    const owner = this.#principal?.userId ?? '';
    const { protection, connected } = this;
    const facts = { protection, connected, kind: 'mesh', owner };
    this.#entry?.update(facts);
  }

  #established() {
    if (this.#closed) return;
    this.#principal = this.#verifier.take(this.protection?.endpoint);
    if (this.#principal === null) {
      this.emit('error', new Error('peer/unverified'));
      return;
    }
    this.#setConnected(true);
  }

  #fail(error, endpoint) {
    this.emit('error', error);
    if (this.#closed || this.#failed || endpoint?.state !== 'failed') return;
    this.#failed = true;
    this.emit('failed', endpoint.code);
  }

  #ended() {
    this.#verifier.reset();
    this.#principal = null;
    this.#transfer.close();
    this.#paint();
  }

  #admits(context) {
    const { principal } = this;
    if (principal === null || context?.sealed !== true) return false;
    return (
      context.peerId === principal.deviceId &&
      context.protection?.endpoint?.id === principal.sessionId
    );
  }

  #register(unit, methods) {
    const guarded = {};
    for (const [name, method] of Object.entries(methods)) {
      guarded[name] = (args, context) => {
        if (!this.#admits(context)) throw new Error('peer/unverified');
        this.used = Date.now();
        return method(args, context);
      };
    }
    this.#peer.register(unit, guarded, { protect: true });
  }

  #takeSync(message) {
    const { principal } = this;
    if (!isSync(message)) return false;
    this.#mesh.emit('sync', { from: principal.deviceId, text: message.text });
    return true;
  }

  #deliver(unit, message) {
    if (!this.connected || this.principal === null) return false;
    this.used = Date.now();
    const options = { peerId: this.remote };
    this.#peer
      .call(unit, 'deliver', message, options)
      .catch((error) => this.emit('error', error));
    return true;
  }

  deliverSync(text) {
    return this.#deliver('sync', { text });
  }

  #takePairing(message) {
    const { principal } = this;
    if (!this.isOwn || !isPairing(message)) return false;
    const { kind, id, text } = message;
    this.#mesh.emit('pairing', { from: principal.deviceId, kind, id, text });
    return true;
  }

  deliverPairing(message) {
    return this.isOwn && this.#deliver('pairing', message);
  }

  #setConnected(connected) {
    if (this.#closed || this.connected === connected) return;
    this.connected = connected;
    this.used = Date.now();
    this.#paint();
    this.emit('state', connected);
  }

  protectedFile(frame) {
    this.used = Date.now();
    return this.#fileLink.request(frame);
  }

  binaryTransfer(frame) {
    this.used = Date.now();
    return this.#transfer.request(frame);
  }

  cancelTransfer(frame) {
    return this.#transfer.cancel(frame);
  }

  close() {
    this.#closed = true;
    this.#ended();
    this.#peer.close();
    this.connected = false;
    this.#entry?.release();
    this.#entry = null;
    this.emit('closed');
  }
}

class Mesh extends Emitter {
  #app = null;
  #links = new Map();
  #pending = new Map();
  #listeners = new Map();
  #held = new Map();
  #release = null;
  #onChanged = null;
  #onSignal = null;
  #lifetime = null;
  #upstream = null;
  #unbindWorker = null;
  #retries = new Map();
  #notices = new Map();
  #mirror = null;
  #blocked = new Map();
  #lists = new Map();
  #members = new Map();
  #asking = new Map();
  #learning = new Set();
  #plan = new Map();
  #screen = [];
  #recent = null;
  #accepted = { direct: [], group: [] };
  #demand = new Map();
  #refusals = new Map();
  #knocks = new Map();
  #answers = new Map();
  #losses = new Map();
  #sweeper = null;

  constructor(app, options = {}) {
    super();
    this.#app = app;
    this.timing = {
      retry: options.retry ?? RETRY_MS,
      retryMax: options.retryMax ?? RETRY_MAX_MS,
      verify: options.verify ?? VERIFY_MS,
      idle: options.idle ?? IDLE_MS,
      sweep: options.sweep ?? SWEEP_MS,
    };
    this.board = options.board ?? protectionBoard;
    this.cooldowns = new Map();
    this.failures = new Map();
    this.local = null;
    this.peers = new Map();
    this.isLeader = false;
    this.#onChanged = ({ scope }) => this.#changed(scope);
    this.#onSignal = (message) => this.receive(message);
  }

  get deviceId() {
    return this.#app.deviceId;
  }

  get connected() {
    return this.#app.connected;
  }

  get links() {
    return this.#links;
  }

  get linked() {
    let count = 0;
    for (const link of this.#links.values()) if (link.connected) count++;
    return count;
  }

  get plan() {
    return this.#plan;
  }

  start() {
    if (this.#lifetime) return;
    const controller = new AbortController();
    this.#lifetime = controller;
    const { signal } = controller;
    this.#sweeper = setInterval(() => this.#sweep(), this.timing.sweep);
    const { locks } = navigator;
    if (!locks) return void this.#lead();
    this.#follow();
    const hold = () =>
      new Promise((resolve) => {
        if (signal.aborted) {
          resolve();
          return;
        }
        this.#release = resolve;
        this.#lead();
      });
    locks.request(LOCK, { signal }, hold).catch((error) => {
      if (!signal.aborted) this.emit('error', error);
    });
  }

  #follow() {
    this.#mirror ??= createMirror({
      board: this.board,
      link: () => this.#app.link,
    });
    this.#mirror.start();
  }

  #lead() {
    this.#mirror?.stop();
    this.isLeader = true;
    this.bindWorker();
    this.emit('leader');
    this.attach().catch((error) => this.emit('error', error));
  }

  browserConnection() {
    return this.#app.metacom;
  }

  handshakeFor(scope) {
    const { identity } = this.#app;
    const source = {
      credential: (args) => identity.credential(args),
      sign: (args) => identity.sign(args),
    };
    return handshakeIdentity(source, scope);
  }

  async accountState(args) {
    const accounts = this.#app.api?.accounts;
    if (!accounts?.state) throw coded('account/missing');
    return accounts.state(args);
  }

  // The roster this device verified: links of a group reach only members
  async memberOf(scope, userId) {
    const lists = this.#app.api?.chat;
    if (meshScope(scope)?.kind !== 'group' || !lists?.member) return null;
    return lists.member({ chat: scope, userId }).catch(() => null);
  }

  async iceConfiguration() {
    const actions = this.#app.deviceActions;
    if (!actions?.iceConfiguration) return { iceServers: [] };
    return actions.iceConfiguration();
  }

  #linkFor(device) {
    const link = this.#links.get(device);
    const isReady = link?.connected && link.principal?.deviceId === device;
    return isReady ? link : null;
  }

  protectedFile(frame) {
    return this.#linkFor(frame.device)?.protectedFile(frame) ?? false;
  }

  binaryTransfer(frame) {
    return this.#linkFor(frame.device)?.binaryTransfer(frame) ?? false;
  }

  cancelTransfer(frame) {
    return this.#links.get(frame.device)?.cancelTransfer(frame);
  }

  bindWorker() {
    const { link, api } = this.#app;
    if (!this.isLeader || !link || this.#unbindWorker) return;
    const peerchat = api?.peerchat?.devices ? api.peerchat : null;
    const peerfiles = api?.peerfiles;
    const { peertransfer, direct } = api ?? {};
    const receive = (message) => this.receive(message, true);
    direct?.on('signal', receive);
    const unbind = bindWorker({
      mesh: this,
      link,
      peerchat,
      peerfiles,
      peertransfer,
      direct,
    });
    this.#unbindWorker = () => {
      direct?.off('signal', receive);
      unbind();
    };
  }

  async listen() {
    const lifetime = this.#lifetime;
    const { metacom } = this.#app;
    if (!lifetime || !metacom || !this.connected) return null;
    await metacom.load('presence', 'signal');
    if (lifetime.signal.aborted || this.#app.metacom !== metacom) return null;
    const api = metacom.api;
    if (this.#upstream !== api) {
      this.#unlisten();
      this.#upstream = api;
    }
    const { presence, signal } = api;
    addListener(presence, 'changed', this.#onChanged);
    addListener(signal, 'message', this.#onSignal);
    return api;
  }

  #unlisten() {
    this.#upstream?.presence?.off('changed', this.#onChanged);
    this.#upstream?.signal?.off('message', this.#onSignal);
    this.#upstream = null;
  }

  async attach() {
    const lifetime = this.#lifetime;
    const api = await this.listen();
    if (!api) return;
    await this.identify();
    if (this.isLeader) await this.announce();
    if (!lifetime.signal.aborted) await this.#listAll();
  }

  async greet() {
    const api = await this.listen();
    if (api && this.isLeader) await this.announce();
  }

  async announce() {
    const presence = this.#app.api?.presence;
    const isReady = this.isLeader && this.connected && presence?.announce;
    if (!isReady || !this.deviceId) return null;
    const peer = this.deviceId;
    const nick = this.#app.username || 'anonymous';
    const status = document.hidden ? 'away' : 'online';
    return presence.announce({ peer, nick, status });
  }

  #followed() {
    const own = this.local ? [accountScope(this.local.userId)] : [];
    const demand = [...this.#demand.keys()];
    return [...new Set([...own, ...this.#screen, ...this.#kept(), ...demand])];
  }

  #kept() {
    const accepted = this.#accepted.direct;
    const recent = this.#recent ?? [];
    const first = recent.filter((scope) => accepted.includes(scope));
    return [...new Set([...first, ...accepted])].slice(0, LIMITS.accounts);
  }

  async #listAll(scopes = this.#followed()) {
    for (const scope of scopes) await this.#list(scope);
    this.#settle();
  }

  async #list(scope) {
    const presence = this.#app.api?.presence;
    if (!this.connected || !presence?.list) return;
    const devices = [];
    let after = '';
    for (let page = 0; page < LIST_PAGES; page++) {
      const args = { scope, after, limit: LIST_LIMIT };
      const found = await presence.list(args).catch(() => null);
      if (!Array.isArray(found?.devices)) return;
      devices.push(...found.devices);
      if (!found.next) break;
      after = found.next;
    }
    await this.#verifyMembers(scope, devices);
    this.#lists.set(scope, devices);
  }

  async #verifyMembers(scope, devices) {
    if (meshScope(scope)?.kind !== 'group') return;
    const found = new Map();
    for (const userId of new Set(devices.map((device) => device.userId))) {
      found.set(userId, await this.memberOf(scope, userId));
    }
    this.#members.set(scope, found);
  }

  #memberHint(scope, userId) {
    return this.#members.get(scope)?.get(userId) ?? null;
  }

  async #noteMember(scope, userId) {
    const member = await this.memberOf(scope, userId);
    const found = this.#members.get(scope) ?? new Map();
    if (found.size >= MEMBERS_LIMIT) found.delete(found.keys().next().value);
    found.set(userId, member);
    this.#members.set(scope, found);
  }

  // A message of a group not listed yet waits for the roster this device
  // verified, then is taken again; messages of one account keep order
  #waitsForMember(scope, userId, retry) {
    if (meshScope(scope)?.kind !== 'group' || !isUserId(userId)) return false;
    if (this.#members.get(scope)?.has(userId)) return false;
    const key = `${scope} ${userId}`;
    const before = this.#asking.get(key) ?? this.#noteMember(scope, userId);
    const after = before.then(retry);
    this.#asking.set(key, after);
    const done = () => {
      if (this.#asking.get(key) === after) this.#asking.delete(key);
    };
    after.then(done, (error) => {
      done();
      this.emit('error', error);
    });
    return true;
  }

  #verifiedMembers() {
    const members = new Map();
    for (const [scope, found] of this.#members) {
      const names = new Set();
      for (const [userId, member] of found) {
        if (member !== null) names.add(userId);
      }
      members.set(scope, names);
    }
    return members;
  }

  #changed(scope) {
    if (!this.#followed().includes(scope)) return;
    this.#list(scope)
      .then(() => this.#settle())
      .catch((error) => this.emit('error', error));
  }

  #learn(scope) {
    if (this.#lists.has(scope) || this.#learning.has(scope)) return;
    if (!this.#followed().includes(scope)) return;
    this.#learning.add(scope);
    this.#list(scope)
      .then(() => this.#settle())
      .catch((error) => this.emit('error', error))
      .finally(() => this.#learning.delete(scope));
  }

  #settle() {
    this.peers = new Map();
    for (const devices of this.#lists.values()) {
      for (const entry of devices) this.peers.set(entry.peer, entry);
    }
    if (this.isLeader) this.#reconcile();
    this.#refreshNotices();
    this.emit('peers');
  }

  focus({ screen, recent } = {}) {
    if (Array.isArray(screen)) this.#screen = screen.slice(0, LIMITS.accounts);
    if (Array.isArray(recent)) this.#recent = recent.slice();
    this.#refocus();
  }

  acceptScopes(kind, scopes) {
    if (!Object.hasOwn(this.#accepted, kind)) return;
    this.#accepted[kind] = scopes.filter((scope) => {
      const found = meshScope(scope);
      return found !== null && found.kind === kind;
    });
    this.#refusals.clear();
    if (this.local) this.#replan();
    for (const link of [...this.#links.values()]) {
      const isOwn = link.reason === 'account';
      if (!isOwn && !this.#isAccepted(link.scope)) this.#drop(link);
    }
    this.emit('links');
    this.#refocus();
  }

  reach(scope) {
    const found = meshScope(scope);
    if (found === null || found.kind === 'account') return false;
    if (!this.#isAccepted(scope)) return false;
    this.#demand.set(scope, Date.now() + this.timing.idle);
    this.#refocus();
    return true;
  }

  #refocus() {
    if (!this.isLeader || !this.#lifetime) return;
    this.#listAll().catch((error) => this.emit('error', error));
  }

  #isAccepted(scope) {
    const { direct, group } = this.#accepted;
    return direct.includes(scope) || group.includes(scope);
  }

  #accepting() {
    return new Set([...this.#accepted.direct, ...this.#accepted.group]);
  }

  #replan() {
    const now = Date.now();
    for (const [scope, until] of this.#demand) {
      if (until <= now) this.#demand.delete(scope);
    }
    const screen = this.#screen.filter((scope) => this.#isAccepted(scope));
    const recent = this.#kept().filter((scope) => this.#isAccepted(scope));
    const linked = new Set();
    for (const link of this.#links.values()) {
      if (link.connected) linked.add(link.remote);
    }
    this.#plan = planLinks({
      local: this.local,
      screen,
      recent,
      demand: [...this.#demand.keys()],
      lists: this.#lists,
      members: this.#verifiedMembers(),
      linked,
    });
    for (const link of this.#links.values()) {
      const planned = this.#plan.get(link.remote);
      const isMoved = planned !== undefined && planned.scope !== link.scope;
      const isSame = planned?.userId === link.principal?.userId;
      if (link.connected && isMoved && isSame) link.retag(planned);
    }
  }

  #reconcile() {
    if (!this.local) return;
    this.#replan();
    if (!this.connected) return;
    for (const link of [...this.#links.values()]) {
      const listed = this.#lists.get(link.scope);
      const entry = listed?.find((device) => device.peer === link.remote);
      const isGone = listed !== undefined && (!entry || !isOnline(entry));
      if (!isGone || link.connected) continue;
      if (this.#isAccepted(link.scope) && link.scope.startsWith('direct:')) {
        continue;
      }
      this.#drop(link);
      this.#showFailure(link.remote);
    }
    for (const scope of this.#followed()) this.#knock(scope);
    for (const [remote, { scope, reason }] of this.#plan) {
      if (this.#isRefused(remote, scope)) continue;
      this.#open(remote, scope, reason);
    }
  }

  #knock(scope, retry = false) {
    const direct = this.#app.api?.direct;
    if (
      !direct?.signal ||
      !scope.startsWith('direct:') ||
      !this.#isAccepted(scope)
    ) {
      return;
    }
    const to = meshScope(scope)?.users.find((id) => id !== this.local.userId);
    if (!to || this.#lists.get(scope)?.some((item) => item.userId === to)) {
      return;
    }
    if (retry) {
      this.#knocks.delete(scope);
    } else if ([...this.#links.values()].some((link) => link.scope === scope)) {
      return;
    }
    if (!once(this.#knocks, scope)) return;
    const data = { protocol: MESH, kind: 'knock' };
    direct
      .signal({ scope, to, data })
      .then((sent) => {
        if (!sent) this.#knocks.delete(scope);
      })
      .catch((error) => {
        if (error.code !== 'signal/offline') this.emit('error', error);
      });
  }

  #open(remote, scope, reason) {
    if (this.#links.has(remote) || this.#pending.has(remote)) return;
    if (this.#retries.has(remote)) return;
    if (this.deviceId > remote) {
      this.#connect(remote, { scope, reason, role: 'offerer' }).catch((error) =>
        this.emit('error', error),
      );
      return;
    }
    const held = this.#held.get(remote);
    const isOffered = held?.scope === scope;
    if (isOffered && Date.now() - held.time < HOLD_MS) {
      const options = { scope, reason, role: 'answerer' };
      this.#connect(remote, options).catch((error) =>
        this.emit('error', error),
      );
      return;
    }
    if (!once(this.#knocks, remote)) return;
    const knock = { protocol: MESH, kind: 'knock' };
    this.#signal(scope, remote, knock).catch(() => {});
  }

  #counts(scope) {
    const counts = { account: 0, direct: 0, group: 0, demand: 0, devices: 0 };
    const links = [...this.#links.values(), ...this.#pending.values()];
    for (const link of links) {
      counts[link.reason]++;
      if (link.scope === scope) counts.devices++;
    }
    return counts;
  }

  #refusal(scope, userId) {
    if (this.#links.size + this.#pending.size >= LINK_LIMIT) {
      return 'mesh/limit';
    }
    const kept = [...this.#screen, ...this.#kept()];
    return refusalOf({
      scope,
      local: this.local,
      userId,
      member: this.#memberHint(scope, userId),
      accepted: this.#accepting(),
      kept,
      counts: this.#counts(scope),
    });
  }

  #reasonOf(scope) {
    return reasonOf(scope, [...this.#screen, ...this.#kept()]);
  }

  #isRefused(remote, scope) {
    const refused = this.#refusals.get(remote);
    if (refused === undefined || refused.scope !== scope) return false;
    return Date.now() < refused.until;
  }

  #refusedBy(remote, scope, code, guest) {
    const link = this.#links.get(remote);
    if (link) {
      if (link.scope !== scope || link.guest !== guest) return;
      if (!link.connected) this.#drop(link);
    } else if (guest || this.#plan.get(remote)?.scope !== scope) {
      return;
    }
    const previous = this.#refusals.get(remote);
    const isLimit = code === 'mesh/limit';
    const delay = isLimit
      ? this.timing.retry
      : nextRetry(previous?.delay ?? 0, this.timing);
    const until = Date.now() + delay;
    this.#refusals.delete(remote);
    this.#refusals.set(remote, { scope, code, until, delay });
    if (this.#refusals.size > HOLD_LIMIT) {
      this.#refusals.delete(this.#refusals.keys().next().value);
    }
    this.emit('links');
  }

  #drop(link) {
    if (this.#links.get(link.remote) === link) {
      this.#links.delete(link.remote);
    }
    link.close();
  }

  #sweep() {
    if (!this.isLeader || !this.connected) return;
    const now = Date.now();
    let isChanged = false;
    for (const link of [...this.#links.values()]) {
      const isPlanned =
        this.#plan.has(link.remote) ||
        (link.scope.startsWith('direct:') &&
          this.#followed().includes(link.scope));
      if (isPlanned || now - link.used < this.timing.idle) continue;
      this.#drop(link);
      isChanged = true;
    }
    if (isChanged) this.emit('links');
    const unlisted = this.#followed().filter(
      (scope) => !this.#lists.has(scope),
    );
    if (unlisted.length === 0) return void this.#reconcile();
    this.#listAll(unlisted).catch((error) => this.emit('error', error));
  }

  pairingOut({ device, kind, id, text }) {
    return this.#linkFor(device)?.deliverPairing({ kind, id, text }) ?? false;
  }

  syncOut({ device, text }) {
    return this.#linkFor(device)?.deliverSync(text) ?? false;
  }

  reachable() {
    const found = [];
    for (const link of this.#links.values()) {
      const { principal } = link;
      if (!link.connected || principal === null) continue;
      const { deviceId, userId } = principal;
      const nick = this.peers.get(link.remote)?.nick ?? '';
      found.push({ deviceId, userId, name: nick });
    }
    return found;
  }

  async identify() {
    const lifetime = this.#lifetime;
    if (this.local) return;
    const found = await this.#app.identity.identity();
    if (lifetime?.signal.aborted || !found) return;
    this.local = { userId: found.userId, deviceId: found.deviceId };
  }

  #failed(remote, link, code) {
    if (this.#links.get(remote) !== link) return;
    const { role, scope, reason, protection } = link;
    this.#drop(link);
    const previous = this.cooldowns.get(remote)?.delay ?? 0;
    const delay = nextRetry(previous, this.timing);
    const until = Date.now() + delay;
    this.cooldowns.set(remote, { until, delay });
    const failure = { code: code || 'EHANDSHAKE', role, scope, reason, until };
    this.#notify(remote, failure, protection);
    clearTimeout(this.#retries.get(remote));
    const retry = () => {
      this.#retries.delete(remote);
      if (this.isLeader && this.#lifetime) this.#reconcile();
    };
    this.#retries.set(remote, setTimeout(retry, delay));
    this.emit('links');
  }

  #notify(remote, failure, base) {
    this.failures.set(remote, failure);
    const { code } = failure;
    const endpoint = { ...base?.endpoint, state: 'failed', code };
    this.#blocked.set(remote, { ...base, endpoint });
    this.#showFailure(remote);
  }

  #show(remote, prefix, facts) {
    const known = this.#notices.get(remote);
    if (known?.prefix === prefix) return void known.handle.update(facts);
    known?.handle.release();
    const handle = this.board.track(`${prefix}${remote}`, facts);
    this.#notices.set(remote, { prefix, handle });
  }

  #untilOf(remote) {
    const failure = this.failures.get(remote);
    const entry = this.peers.get(remote);
    const isAutomatic = Boolean(entry && isOnline(entry));
    return failure && isAutomatic ? failure.until : 0;
  }

  notes() {
    const found = new Map();
    for (const [remote, link] of this.#links) {
      const { principal } = link;
      if (!link.connected || principal === null) continue;
      const { protection } = link;
      const owner = principal.userId;
      found.set(remote, { device: remote, state: 'linked', protection, owner });
    }
    for (const [remote, { prefix }] of this.#notices) {
      const device = remote;
      if (prefix === 'connecting:') {
        found.set(remote, { device, state: 'connecting' });
        continue;
      }
      const protection = this.#blocked.get(remote);
      const until = this.#untilOf(remote);
      found.set(remote, { device, state: 'failed', protection, until });
    }
    const list = [...found.values()].map(readNote);
    return list.filter((note) => note !== null).slice(0, MAX_NOTES);
  }

  #showFailure(remote) {
    const failure = this.failures.get(remote);
    const protection = this.#blocked.get(remote);
    if (!failure || !protection) return;
    const until = this.#untilOf(remote);
    const retry = () => this.#again(remote);
    this.#show(remote, 'failed:', { protection, kind: 'mesh', until, retry });
  }

  #showConnecting(remote) {
    const facts = { protection: null, kind: 'mesh', connecting: true };
    this.#show(remote, 'connecting:', facts);
  }

  #refreshNotices() {
    for (const [remote, { prefix }] of this.#notices) {
      if (prefix === 'failed:') this.#showFailure(remote);
    }
  }

  #forget(remote) {
    this.failures.delete(remote);
    this.#blocked.delete(remote);
    this.#notices.get(remote)?.handle.release();
    this.#notices.delete(remote);
  }

  #settled(remote, link) {
    if (!link.connected) return void this.#lost(remote, link);
    if (link.principal !== null) {
      this.cooldowns.delete(remote);
      this.#answers.delete(remote);
      this.#refusals.delete(remote);
      this.#forget(remote);
    }
    this.emit('links');
  }

  #lost(remote, link) {
    if (this.#links.get(remote) !== link) return;
    this.#drop(link);
    this.emit('links');
    const isLive = this.isLeader && this.#lifetime !== null;
    if (isLive && once(this.#losses, remote)) this.#reconcile();
  }

  #again(remote) {
    this.retry(remote).catch((error) => this.emit('error', error));
  }

  async retry(remote) {
    const failure = this.failures.get(remote);
    if (!failure || !this.isLeader || !this.#lifetime) return false;
    if (this.#links.has(remote) || this.#pending.has(remote)) return false;
    if (!this.connected) return false;
    clearTimeout(this.#retries.get(remote));
    this.#retries.delete(remote);
    const { scope, reason, role } = failure;
    if (scope.startsWith('direct:') && !this.#plan.has(remote)) {
      this.#knock(scope, true);
    } else {
      await this.#connect(remote, { scope, reason, role });
    }
    return true;
  }

  async #connect(remote, { scope, reason, role, guest = false }) {
    if (!isDeviceId(remote) || remote === this.deviceId) return;
    if (this.#links.has(remote) || this.#pending.has(remote)) return;
    if (this.#links.size + this.#pending.size >= LINK_LIMIT) return;
    if (!this.connected) return;
    const pending = this.#pending;
    const lifetime = this.#lifetime;
    pending.set(remote, { scope, reason });
    try {
      await this.identify();
      const configuration = await this.iceConfiguration().catch(() => null);
      if (!canConnect(configuration)) return;
      if (reason !== 'account' && !this.#isAccepted(scope)) return;
      if (lifetime.signal.aborted || !this.local) return;
      const options = { scope, reason, role, configuration, guest };
      const link = new PeerLink(this, remote, options);
      link.on('state', () => this.#settled(remote, link));
      link.on('error', (error) => this.emit('error', error));
      link.on('failed', (code) => this.#failed(remote, link, code));
      link.on('closed', () => this.#lost(remote, link));
      this.#links.set(remote, link);
      if (this.failures.has(remote)) this.#showConnecting(remote);
      this.emit('links');
    } finally {
      pending.delete(remote);
    }
  }

  serverChanged() {
    this.emit('links');
    if (this.connected) {
      this.attach().catch((error) => this.emit('error', error));
    }
  }

  signaling(link) {
    return {
      send: (message) =>
        this.#signal(link.scope, link.remote, message, link.guest),
      subscribe: (listener) => this.#listen(link, listener),
      close: () => {},
    };
  }

  async #signal(scope, to, data, guest = false) {
    if (!this.connected) return false;
    const { signal, direct } = this.#app.api;
    try {
      if (guest) return await direct.signal({ scope, to, data });
      if (!signal?.send) return false;
      return await signal.send({ scope, to, data });
    } catch (error) {
      const code = error?.code ?? error?.message;
      const isRefused = typeof code === 'string' && code.startsWith('signal/');
      if (isRefused) this.#refusedBy(to, scope, code, guest);
      throw error;
    }
  }

  #listen(link, listener) {
    const { remote } = link;
    const listeners = this.#listeners.get(remote) ?? new Set();
    const entry = { link, listener };
    listeners.add(entry);
    this.#listeners.set(remote, listeners);
    this.#replay(remote, entry);
    return () => listeners.delete(entry);
  }

  #hold(message) {
    const { scope, from, data, guest } = message;
    if (this.#held.size >= HOLD_LIMIT) this.#sweepHeld();
    const held = this.#held.get(from);
    const isSame =
      held?.generation === data.generation &&
      held.scope === scope &&
      held.guest === guest;
    const isFull = !held && this.#held.size >= HOLD_LIMIT;
    if (isFull) return false;
    const generation = data.generation;
    const entry = isSame
      ? held
      : { generation, scope, guest, messages: [], time: 0 };
    if (entry.messages.length >= HOLD_LIMIT) return false;
    entry.messages.push(data);
    entry.time = Date.now();
    this.#held.set(from, entry);
    return true;
  }

  #sweepHeld() {
    const now = Date.now();
    for (const [source, held] of this.#held) {
      if (now - held.time >= HOLD_MS) this.#held.delete(source);
    }
  }

  #replay(remote, entry) {
    const held = this.#held.get(remote);
    if (
      !held ||
      held.scope !== entry.link.scope ||
      held.guest !== entry.link.guest
    ) {
      return;
    }
    this.#held.delete(remote);
    const isFresh = Date.now() - held.time < HOLD_MS;
    if (!isFresh) return;
    queueMicrotask(() => {
      if (!this.#listeners.get(remote)?.has(entry)) return;
      for (const message of held.messages) entry.listener(message);
    });
  }

  receive(message, guest = false) {
    const { scope, from, userId, data } = message ?? {};
    const incoming = { scope, from, userId, data, guest };
    if (!this.isLeader || !isDeviceId(from) || meshScope(scope) === null) {
      return false;
    }
    const retry = () => void this.receive(message, guest);
    if (this.#waitsForMember(scope, userId, retry)) return true;
    const member = this.#memberHint(scope, userId);
    const isAdmitted = admits(scope, this.local, userId, member);
    if (guest && (!this.#isAccepted(scope) || !isAdmitted)) return false;
    this.#learn(scope);
    if (data?.protocol === MESH) return this.#meshFrame(incoming);
    if (data?.protocol !== RTC || data.target !== this.deviceId) return false;
    if (data.source !== from) return false;
    const listeners = this.#listeners.get(from) ?? new Set();
    const matching = [...listeners].filter(
      ({ link }) =>
        link.guest === guest && (link.scope === scope || link.connected),
    );
    if (matching.length > 0) {
      for (const entry of matching) entry.listener(data);
      return true;
    }
    return this.#offered(incoming);
  }

  #offered(incoming) {
    const { scope, from, userId, data, guest } = incoming;
    if (this.deviceId > from) return false;
    if (data.description?.type !== 'offer') {
      const held = this.#held.get(from);
      const isHeld =
        held?.generation === data.generation && held.guest === guest;
      return isHeld && held.scope === scope && this.#hold(incoming);
    }
    const stale = this.#links.get(from);
    if (stale) this.#drop(stale);
    const code = this.#refusal(scope, userId);
    if (code !== '') {
      this.#refuse(scope, from, code, guest);
      return false;
    }
    if (!this.#hold(incoming)) return false;
    if (this.#retries.has(from)) return true;
    const reason = this.#reasonOf(scope);
    const options = { scope, reason, role: 'answerer', guest };
    this.#connect(from, options).catch((error) => this.emit('error', error));
    return true;
  }

  #refuse(scope, to, code, guest) {
    if (!once(this.#answers, to)) return;
    const refusal = { protocol: MESH, kind: 'refuse', code };
    this.#signal(scope, to, refusal, guest).catch(() => {});
  }

  #meshFrame({ scope, from, userId, data, guest }) {
    if (data.kind === 'refuse' && isCode(data.code)) {
      this.#refusedBy(from, scope, data.code, guest);
      return true;
    }
    if (data.kind !== 'knock' || this.deviceId === from) return false;
    if (this.#links.has(from) || this.#pending.has(from)) return false;
    if (this.#retries.has(from)) return false;
    const code = this.#refusal(scope, userId);
    if (code !== '') {
      this.#refuse(scope, from, code, guest);
      return false;
    }
    const reason = this.#reasonOf(scope);
    if (this.deviceId < from) {
      if (guest || !scope.startsWith('direct:') || !once(this.#answers, from)) {
        return false;
      }
      this.#signal(scope, from, data).catch(() => {});
      return true;
    }
    const options = { scope, reason, role: 'offerer', guest };
    this.#connect(from, options).catch((error) => this.emit('error', error));
    return true;
  }

  stop() {
    for (const timer of this.#retries.values()) clearTimeout(timer);
    this.#retries.clear();
    clearInterval(this.#sweeper);
    this.#sweeper = null;
    this.cooldowns.clear();
    this.#refusals.clear();
    this.#knocks.clear();
    this.#answers.clear();
    this.#losses.clear();
    this.#demand.clear();
    for (const remote of [...this.failures.keys()]) this.#forget(remote);
    this.#mirror?.stop();
    this.#lifetime?.abort();
    this.#lifetime = null;
    this.isLeader = false;
    this.#unbindWorker?.();
    this.#unbindWorker = null;
    this.#unlisten();
    for (const link of this.#links.values()) link.close();
    this.#links.clear();
    this.#pending = new Map();
    this.#listeners.clear();
    this.#held.clear();
    this.#lists.clear();
    this.#members.clear();
    this.#asking.clear();
    this.#learning.clear();
    this.#plan = new Map();
    this.peers.clear();
    this.local = null;
    this.#release?.();
    this.#release = null;
  }
}

export { LINK_LIMIT, HANDSHAKE_MS, RETRY_MS, RETRY_MAX_MS };
export { nextRetry, Mesh };
