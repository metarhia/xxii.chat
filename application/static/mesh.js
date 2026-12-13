import { Metacom, MetacomPeer } from './metacom.js';
import { Emitter } from './metautil.js';
import { protectionBoard } from './protection-board.js';
import { MAX_NOTES, readNote } from './mesh-notes.js';
import { createMirror } from './mesh-mirror.js';
import { isDeviceId } from './ids.js';
import { authorizeSync, pin, SYNC_TEXT_MAX } from './mesh-rules.js';
import { VERIFY_MS } from './peer-session.js';
import { createPeerVerifier, handshakeIdentity } from './peer-session.js';
import { createMembershipCache } from './membership-cache.js';
import { bindWorker } from './personal-mesh.js';
import { createKnownCall } from './known-call.js';
import { createPeerFileLink } from './peer-file-link.js';
import { createHostedPeerLink } from './hosted-peer-link.js';
import { TRANSFER_MS } from './hosted-peer-files.js';
import { CONTROL, createPeerTransferLink } from './peer-transfer-link.js';

const ICE = { iceServers: [] };
const LOCK = 'xxii:mesh';
const PROTOCOL = 'metacom:rtc';
const LINK_UNITS = ['pairing', 'sync', 'peerfiles', 'hostedpeer', CONTROL];
const SESSION_ROLES = { answerer: 'responder', offerer: 'initiator' };
const PAIRING_KINDS = ['offer', 'message', 'request', 'closed'];
const PAIRING_TEXT_MAX = 20000;
const HANDSHAKE_MS = { answerer: 15000, offerer: 10000 };
const HOLD_MS = 5000;
const HOLD_LIMIT = 64;
const CACHE_USERS = 64;
const LINK_LIMIT = 16;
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

const addListener = (emitter, name, listener) => {
  if (!emitter || emitter.listeners(name).includes(listener)) return;
  emitter.on(name, listener);
};

class PeerLink extends Emitter {
  #mesh = null;
  #host = null;
  #client = null;
  #onPairing = (message) => this.#takePairing(message);
  #onSync = (message) => this.#takeSync(message);
  #closed = false;
  #failed = false;
  #entry = null;
  #verifier = null;
  #principal = null;
  #fileLink;
  #hostedLink;
  #transfer;

  constructor(mesh, remote, role) {
    super();
    this.#mesh = mesh;
    this.remote = remote;
    this.#fileLink = createPeerFileLink({
      principal: () => this.principal,
      browser: () => mesh.browserConnection(),
      report: (error) => this.emit('error', error),
    });
    this.#hostedLink = createHostedPeerLink({
      principal: () => this.principal,
      browser: () => mesh.browserConnection(),
      report: (error) => this.emit('error', error),
    });
    this.#transfer = createPeerTransferLink({
      principal: () => this.principal,
      browser: () => mesh.browserConnection(),
      report: (error) => this.emit('error', error),
    });
    this.role = role ?? (mesh.deviceId < remote ? 'answerer' : 'offerer');
    this.connected = false;
    const entry = { protection: null, connected: false, kind: 'mesh' };
    this.#entry = mesh.board.track(`mesh:${remote}`, entry);
    this.#verifier = createPeerVerifier({
      deviceId: mesh.deviceId,
      remote,
      role: SESSION_ROLES[this.role],
      cache: mesh.cache,
      expected: () => mesh.expected(remote),
      report: (error) => this.emit('error', error),
      timeout: mesh.timing.verify,
    });
    const rtc = {
      localId: mesh.deviceId,
      peerId: remote,
      role: this.role,
      signaling: mesh.signaling(remote),
      configuration: ICE,
      handshakeTimeout: HANDSHAKE_MS[this.role],
    };
    const protection = {
      session: 'required',
      identity: mesh.handshake,
      verify: (peer) => this.#verifier.verify(peer),
      protect: LINK_UNITS,
    };
    if (this.role === 'answerer') {
      const names = [`rtc:${mesh.deviceId}`];
      this.#serve(rtc, { ...protection, requireKey: true, names });
    } else {
      this.#join(rtc, protection);
    }
  }

  get principal() {
    return this.#principal;
  }

  get remoteApi() {
    return this.#client?.api ?? null;
  }

  get protection() {
    if (this.#host) return this.#host.protection(this.remote) ?? null;
    return this.#client?.protection ?? null;
  }

  #paint() {
    const owner = this.#principal?.userId ?? '';
    const { protection, connected } = this;
    const facts = { protection, connected, kind: 'mesh', owner };
    this.#entry?.update(facts);
  }

  #established(endpoint) {
    if (this.#closed) return false;
    const principal = this.#verifier.take(endpoint);
    this.#principal = principal;
    if (principal === null) {
      this.emit('error', new Error('peer/unverified'));
      return false;
    }
    pin(this.#mesh.pins, this.remote, principal);
    return true;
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
    this.#hostedLink.reset();
    this.#transfer.close();
    this.#paint();
  }

  #admits(context) {
    const { principal } = this;
    if (principal === null || context?.sealed !== true) return false;
    return context.protection?.endpoint?.id === principal.sessionId;
  }

  #guard(methods) {
    const guarded = {};
    for (const [name, method] of Object.entries(methods)) {
      guarded[name] = (args, context) => {
        if (!this.#admits(context)) throw new Error('peer/unverified');
        return method(args, context);
      };
    }
    return guarded;
  }

  #serve(rtc, protection) {
    const host = new MetacomPeer({ rtc, protection });
    const sealed = {
      register: (unit, methods) =>
        host.register(unit, this.#guard(methods), { protect: true }),
      broadcast: (name, data) => host.broadcast(name, data),
    };
    sealed.register('pairing', this.#pairingApi());
    sealed.register('sync', this.#syncApi());
    this.#fileLink.serve(sealed);
    this.#hostedLink.serve(sealed);
    this.#transfer.serve(sealed);
    host.on('connect', () => {
      const endpoint = host.protection(this.remote)?.endpoint;
      if (!this.#established(endpoint)) return;
      this.#setConnected(true);
      this.#hostedLink.kick();
    });
    host.on('disconnect', () => {
      this.#ended();
      this.#setConnected(false);
    });
    host.on('protection', ({ peerId }) => {
      if (peerId === this.remote) this.#paint();
    });
    host.on('error', (error) => {
      this.#fail(error, host.protection(this.remote)?.endpoint);
    });
    this.#host = host;
    host.open().catch((error) => this.emit('error', error));
  }

  #pairingApi() {
    return { deliver: async (message) => this.#takePairing(message) };
  }

  #syncApi() {
    return { deliver: async (message) => this.#takeSync(message) };
  }

  #takeSync(message) {
    const { principal } = this;
    if (principal === null || !isSync(message)) return false;
    const { local } = this.#mesh;
    const text = message.text;
    if (!authorizeSync({ text, local, principal })) return false;
    this.#mesh.emit('sync', { from: principal.deviceId, text: message.text });
    return true;
  }

  deliverSync(text) {
    if (!this.connected || this.principal === null) return false;
    if (this.#host) {
      this.#host.broadcast('sync/message', { text });
      return true;
    }
    const deliver = this.#client.api.sync?.deliver;
    if (!deliver) return false;
    deliver({ text }).catch((error) => this.emit('error', error));
    return true;
  }

  #takePairing(message) {
    const { principal } = this;
    if (principal === null || !isPairing(message)) return false;
    const { kind, id, text } = message;
    this.#mesh.emit('pairing', { from: principal.deviceId, kind, id, text });
    return true;
  }

  deliverPairing(message) {
    if (!this.connected || this.principal === null) return false;
    if (this.#host) {
      this.#host.broadcast('pairing/message', message);
      return true;
    }
    const deliver = this.#client.api.pairing?.deliver;
    if (!deliver) return false;
    deliver(message).catch((error) => this.emit('error', error));
    return true;
  }

  #join(rtc, protection) {
    const client = Metacom.create(this.remote, {
      transport: 'webrtc',
      rtc,
      protection,
    });
    this.#client = client;
    client.on('open', () => {
      if (!this.#established(client.protection?.endpoint)) return;
      this.#joined().catch((error) => this.emit('error', error));
    });
    client.on('close', () => {
      this.#ended();
      this.#setConnected(false);
    });
    client.on('protection', () => this.#paint());
    client.on('error', (error) => {
      this.#fail(error, client.protection?.endpoint);
    });
    client.open().catch(() => {});
  }

  async #joined() {
    const client = this.#client;
    const { principal } = this;
    await client.load(...LINK_UNITS);
    if (this.#closed || this.principal !== principal) return;
    const { pairing, sync } = client.api;
    addListener(pairing, 'message', this.#onPairing);
    addListener(sync, 'message', this.#onSync);
    this.#fileLink.join(client);
    this.#hostedLink.join(client);
    this.#transfer.join(client);
    this.#setConnected(true);
    this.#hostedLink.kick();
  }

  #setConnected(connected) {
    if (this.#closed || this.connected === connected) return;
    this.connected = connected;
    this.#paint();
    this.emit('state', connected);
  }

  protectedFile(frame) {
    return this.#fileLink.request(frame);
  }

  binaryTransfer(frame) {
    return this.#transfer.request(frame);
  }

  cancelTransfer(frame) {
    return this.#transfer.cancel(frame);
  }

  hostedFile(file, signal) {
    return this.#hostedLink.file(file, signal);
  }

  close() {
    this.#closed = true;
    this.#fileLink.close();
    this.#hostedLink.close();
    this.#transfer.close();
    const api = this.#client?.api;
    api?.pairing?.off('message', this.#onPairing);
    api?.sync?.off('message', this.#onSync);
    this.#verifier.reset();
    this.#principal = null;
    this.#host?.close();
    this.#client?.close();
    this.connected = false;
    this.#entry?.release();
    this.#entry = null;
  }
}

class Mesh extends Emitter {
  #app = null;
  #links = new Map();
  #pending = new Set();
  #listeners = new Map();
  #held = new Map();
  #release = null;
  #onUpdate = null;
  #onSignal = null;
  #routes = new Map();
  #known = new Map();
  #onPrivate = (message) => {
    this.#receivePrivate(message, 'selected').catch((error) =>
      this.emit('error', error),
    );
  };
  #onKnownSignal = (message) => {
    this.#receivePrivate(message, 'known').catch((error) =>
      this.emit('error', error),
    );
  };
  #lifetime = null;
  #upstream = null;
  #unbindWorker = null;
  #retries = new Map();
  #notices = new Map();
  #mirror = null;
  #blocked = new Map();

  constructor(app, options = {}) {
    super();
    this.#app = app;
    this.timing = {
      retry: options.retry ?? RETRY_MS,
      retryMax: options.retryMax ?? RETRY_MAX_MS,
      verify: options.verify ?? VERIFY_MS,
    };
    this.board = options.board ?? protectionBoard;
    this.cooldowns = new Map();
    this.failures = new Map();
    this.local = null;
    this.pins = new Map();
    this.cache = createMembershipCache({ max: CACHE_USERS });
    this.peers = new Map();
    this.isLeader = false;
    this.handshake = handshakeIdentity({
      credential: () => app.identity.credential(),
      sign: (args) => app.identity.sign(args),
    });
    this.#onUpdate = ({ peers }) => this.update(peers);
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

  start() {
    if (this.#lifetime) return;
    const controller = new AbortController();
    this.#lifetime = controller;
    const { signal } = controller;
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

  protectedFile(frame) {
    const link = this.#links.get(frame.device);
    if (!link?.connected || link.principal === null) return false;
    return link.protectedFile(frame);
  }

  binaryTransfer(frame) {
    return this.#links.get(frame.device)?.binaryTransfer(frame);
  }

  cancelTransfer(frame) {
    return this.#links.get(frame.device)?.cancelTransfer(frame);
  }

  async hostedFile(file, signal) {
    if (!this.isLeader) return null;
    const timeout = AbortSignal.timeout(TRANSFER_MS);
    const transfer = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let tried = 0;
    for (const [device, link] of this.#links) {
      if (transfer.aborted || tried >= 2) break;
      if (!link.connected || !link.principal || !this.peers.has(device)) {
        continue;
      }
      tried++;
      const available = await link.hostedFile(file, transfer).catch(() => null);
      signal?.throwIfAborted();
      if (available) return available;
    }
    return null;
  }

  bindWorker() {
    const { link, api } = this.#app;
    if (!this.isLeader || !link || this.#unbindWorker) return;
    const peersync = api?.peersync?.devices ? api.peersync : null;
    const peerfiles = api?.peerfiles;
    const { peertransfer } = api ?? {};
    this.#unbindWorker = bindWorker({
      mesh: this,
      link,
      peersync,
      peerfiles,
      peertransfer,
    });
  }

  async listen() {
    const lifetime = this.#lifetime;
    const { metacom } = this.#app;
    if (!lifetime || !metacom || !this.connected) return null;
    await metacom.load('presence', 'signal', 'peersignal');
    if (lifetime.signal.aborted || this.#app.metacom !== metacom) return null;
    const api = metacom.api;
    if (this.#upstream !== api) {
      this.#unlisten();
      this.#upstream = api;
    }
    const { presence, signal, peersignal } = api;
    addListener(presence, 'update', this.#onUpdate);
    addListener(signal, 'message', this.#onSignal);
    addListener(signal, 'privateMessage', this.#onPrivate);
    addListener(peersignal, 'message', this.#onKnownSignal);
    return api;
  }

  #unlisten() {
    this.#upstream?.presence?.off('update', this.#onUpdate);
    this.#upstream?.signal?.off('message', this.#onSignal);
    this.#upstream?.signal?.off('privateMessage', this.#onPrivate);
    this.#upstream?.peersignal?.off('message', this.#onKnownSignal);
    this.#upstream = null;
  }

  async attach() {
    const lifetime = this.#lifetime;
    const api = await this.listen();
    if (!api) return;
    const presence = api.presence;
    const list = this.isLeader ? await this.announce() : await presence.list();
    if (!lifetime.signal.aborted) this.update(list);
  }

  async greet() {
    const lifetime = this.#lifetime;
    const api = await this.listen();
    if (!api || !this.isLeader) return;
    const list = await this.announce();
    if (lifetime.signal.aborted || !Array.isArray(list)) return;
    this.peers = new Map(list.map((entry) => [entry.peer, entry]));
    this.#refreshNotices();
    this.emit('peers');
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

  update(list) {
    if (!Array.isArray(list)) return;
    this.peers = new Map(list.map((entry) => [entry.peer, entry]));
    if (this.isLeader) this.#reconcile();
    this.#refreshNotices();
    this.emit('peers');
  }

  #reconcile() {
    for (const link of this.#links.values()) {
      const entry = this.peers.get(link.remote);
      const isGone = !entry || !isOnline(entry);
      if (!isGone || link.connected || this.#routes.has(link.remote)) continue;
      link.close();
      this.#links.delete(link.remote);
      this.#showFailure(link.remote);
    }
    for (const entry of this.peers.values()) {
      const isSelf = entry.peer === this.deviceId;
      if (isSelf || !isOnline(entry)) continue;
      this.#connect(entry.peer).catch((error) => this.emit('error', error));
    }
  }

  pairingOut({ device, kind, id, text }) {
    for (const link of this.#links.values()) {
      const isTarget = link.principal?.deviceId === device;
      if (isTarget && link.deliverPairing({ kind, id, text })) return true;
    }
    return false;
  }

  syncOut({ device, text }) {
    for (const link of this.#links.values()) {
      const isTarget = link.principal?.deviceId === device;
      if (isTarget && link.deliverSync(text)) return true;
    }
    return false;
  }

  dropDevice(device) {
    for (const [remote, link] of [...this.#links]) {
      if (link.principal?.deviceId !== device) continue;
      link.close();
      this.#links.delete(remote);
    }
    this.#forget(device);
    this.emit('links');
  }

  reachable() {
    const found = new Map();
    for (const link of this.#links.values()) {
      const { principal } = link;
      if (!link.connected || principal === null) continue;
      const { deviceId, userId } = principal;
      const nick = this.peers.get(link.remote)?.nick ?? '';
      found.set(deviceId, { deviceId, userId, name: nick });
    }
    return [...found.values()];
  }

  async identify() {
    const lifetime = this.#lifetime;
    if (this.local) return;
    const found = await this.#app.identity.identity();
    if (lifetime?.signal.aborted || !found) return;
    this.local = { userId: found.userId, deviceId: found.deviceId };
  }

  async expected(remote) {
    const expected = { deviceId: remote };
    const userId = this.pins.get(remote);
    if (userId === undefined) return expected;
    expected.userId = userId;
    const { local } = this;
    if (!local || userId === local.userId || this.#routes.has(remote)) {
      return expected;
    }
    const lifetime = this.#lifetime;
    const membership = await this.#app.identity.membership().catch(() => null);
    if (
      lifetime !== this.#lifetime ||
      local !== this.local ||
      this.pins.get(remote) !== userId ||
      this.#routes.has(remote)
    ) {
      throw new Error('peer/changed');
    }
    const isAdmitted =
      membership?.state === 'ready' &&
      membership.userId === local.userId &&
      membership.conflict === null &&
      membership.devices.some((entry) => entry.deviceId === remote);
    if (isAdmitted) {
      expected.userId = local.userId;
      this.pins.set(remote, local.userId);
    }
    return expected;
  }

  #failed(remote, link, code) {
    if (this.#links.get(remote) !== link) return;
    const { role, protection } = link;
    link.close();
    this.#links.delete(remote);
    const previous = this.cooldowns.get(remote)?.delay ?? 0;
    const delay = nextRetry(previous, this.timing);
    const until = Date.now() + delay;
    this.cooldowns.set(remote, { until, delay });
    const failure = { code: code || 'EHANDSHAKE', role, until };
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
    if (link.connected && link.principal !== null) {
      this.cooldowns.delete(remote);
      this.#forget(remote);
    }
    this.emit('links');
  }

  #again(remote) {
    this.retry(remote).catch((error) => this.emit('error', error));
  }

  async retry(remote) {
    const failure = this.failures.get(remote);
    if (!failure || !this.isLeader || !this.#lifetime) return false;
    if (this.#links.has(remote) || this.#pending.has(remote)) return false;
    clearTimeout(this.#retries.get(remote));
    this.#retries.delete(remote);
    await this.#connect(remote, failure.role);
    return true;
  }

  async #connect(remote, role) {
    if (!isDeviceId(remote) || remote === this.deviceId) return;
    if (this.#links.has(remote) || this.#pending.has(remote)) return;
    if (this.#retries.has(remote)) return;
    if (this.#links.size + this.#pending.size >= LINK_LIMIT) return;
    const pending = this.#pending;
    const lifetime = this.#lifetime;
    pending.add(remote);
    try {
      await this.identify();
      if (lifetime.signal.aborted || !this.local) return;
      const link = new PeerLink(this, remote, role);
      link.on('state', () => this.#settled(remote, link));
      link.on('error', (error) => this.emit('error', error));
      link.on('failed', (code) => this.#failed(remote, link, code));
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

  signaling(remote) {
    return {
      send: (message) => this.route(message),
      subscribe: (listener) => this.#listen(remote, listener),
      close: () => {},
    };
  }

  #listen(remote, listener) {
    const listeners = this.#listeners.get(remote) ?? new Set();
    listeners.add(listener);
    this.#listeners.set(remote, listeners);
    this.#replay(remote, listener);
    return () => listeners.delete(listener);
  }

  #hold(message) {
    const { source, generation } = message;
    const held = this.#held.get(source);
    const isSame = held?.generation === generation;
    const isFull = !held && this.#held.size >= HOLD_LIMIT;
    if (isFull) return false;
    const entry = isSame ? held : { generation, messages: [], time: 0 };
    if (entry.messages.length >= HOLD_LIMIT) return false;
    entry.messages.push(message);
    entry.time = Date.now();
    this.#held.set(source, entry);
    return true;
  }

  #replay(remote, listener) {
    const held = this.#held.get(remote);
    if (!held) return;
    this.#held.delete(remote);
    const isFresh = Date.now() - held.time < HOLD_MS;
    if (!isFresh) return;
    queueMicrotask(() => {
      if (!this.#listeners.get(remote)?.has(listener)) return;
      for (const message of held.messages) listener(message);
    });
  }

  async connectKnown({ device, endpoint }) {
    if (!this.isLeader || !this.#lifetime) {
      throw new Error('Open the tab handling peer connections');
    }
    if (this.#links.get(device)?.connected) return;
    const api = this.#app.api?.peersignal;
    if (!api?.open) throw new Error('Private signaling is unavailable');
    const result = await api.open({ device, endpoint });
    if (result.deviceId !== device || !this.isLeader) {
      await api.close({ device });
      throw new Error('Private signaling changed during connection');
    }
    this.#links.get(device)?.close();
    this.#links.delete(device);
    this.#forget(device);
    clearTimeout(this.#retries.get(device));
    this.#retries.delete(device);
    this.#routes.set(device, 'known');
    this.pins.set(device, result.userId);
    this.#known.set(result.userId, { device, endpoint });
    await this.#connect(device, 'offerer');
  }

  async callRoute(userId, chat) {
    const found = this.#known.get(userId);
    if (!found) return null;
    const api = this.#app.api.peersignal;
    const { token } = await api.openCall({ ...found, chat });
    return createKnownCall(api, token);
  }

  async #receivePrivate(message, route) {
    const source = message?.source;
    if (
      !this.isLeader ||
      !isDeviceId(source) ||
      message.target !== this.deviceId ||
      message.protocol !== PROTOCOL
    ) {
      return false;
    }
    if (this.#routes.get(source) === route && this.#links.has(source)) {
      return this.receive(message);
    }
    if (route === 'known' || this.#links.get(source)?.connected) return false;
    const lifetime = this.#lifetime;
    const userId = await this.#app.api.peersignal.verify({ device: source });
    if (!userId || !lifetime || lifetime.signal.aborted) return false;
    if (this.#routes.get(source) === route && this.#links.has(source)) {
      return this.receive(message);
    }
    this.#links.get(source)?.close();
    this.#links.delete(source);
    this.#routes.set(source, route);
    this.pins.set(source, userId);
    if (!this.#hold(message)) return false;
    await this.#connect(source, 'answerer');
    return true;
  }

  async route(message) {
    const { signal, peersignal } = this.#app.api ?? {};
    const route = this.#routes.get(message.target);
    if (route === 'known') return peersignal?.send({ message });
    if (route === 'selected') return signal?.private({ message });
    if (this.connected && signal?.send) return signal.send({ message });
    return false;
  }

  receive(message) {
    if (message?.protocol !== PROTOCOL || message.target !== this.deviceId) {
      return false;
    }
    const { source } = message;
    const listeners = this.#listeners.get(source);
    const isWaiting = !listeners || listeners.size === 0;
    if (isWaiting) {
      const isHeld = this.isLeader && this.#hold(message);
      if (isHeld) this.#revive(source);
      return isHeld;
    }
    for (const listener of listeners) listener(message);
    return true;
  }

  #revive(remote) {
    const entry = this.peers.get(remote);
    if (!entry || !isOnline(entry) || this.#routes.has(remote)) return;
    this.#connect(remote).catch((error) => this.emit('error', error));
  }

  stop() {
    for (const timer of this.#retries.values()) clearTimeout(timer);
    this.#retries.clear();
    this.cooldowns.clear();
    for (const remote of [...this.failures.keys()]) this.#forget(remote);
    this.#mirror?.stop();
    this.#lifetime?.abort();
    this.#lifetime = null;
    this.isLeader = false;
    this.#unbindWorker?.();
    this.#unbindWorker = null;
    this.#unlisten();
    for (const [device, route] of this.#routes) {
      if (route === 'known') {
        this.#app.api?.peersignal?.close({ device }).catch(() => {});
      }
    }
    this.#routes.clear();
    this.#known.clear();
    for (const link of this.#links.values()) link.close();
    this.#links.clear();
    this.#pending = new Set();
    this.#listeners.clear();
    this.#held.clear();
    this.pins.clear();
    this.peers.clear();
    this.local = null;
    this.#release?.();
    this.#release = null;
  }
}

export { LINK_LIMIT, HANDSHAKE_MS, RETRY_MS, RETRY_MAX_MS, nextRetry, Mesh };
