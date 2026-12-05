import { Metacom, MetacomPeer } from './metacom.js';
import { Emitter } from './metautil.js';
import { isDeviceId } from './ids.js';
import { authorizeSync, pin, SYNC_TEXT_MAX } from './mesh-rules.js';
import { createPeerAuth } from './peer-auth.js';
import { createFingerprints } from './rtc-binding.js';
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
const LINK_UNITS = [
  'auth',
  'pairing',
  'sync',
  'peerfiles',
  'hostedpeer',
  CONTROL,
];
const PAIRING_KINDS = ['offer', 'message', 'request', 'closed'];
const PAIRING_TEXT_MAX = 20000;
const HANDSHAKE_MS = { answerer: 15000, offerer: 10000 };
const HOLD_MS = 5000;
const HOLD_LIMIT = 64;
const CACHE_USERS = 64;
const LINK_LIMIT = 16;

const isOnline = (entry) => entry.status !== 'offline';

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
  #fingerprints = null;
  #auth = null;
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
    this.#fingerprints = createFingerprints({
      localId: mesh.deviceId,
      remoteId: remote,
      role: this.role,
    });
    this.#auth = createPeerAuth({
      deviceId: mesh.deviceId,
      authenticate: (args) => mesh.authenticate(args),
      fingerprints: () => this.#fingerprints.read(),
      cache: mesh.cache,
      expected: () => mesh.expected(remote),
    });
    const rtc = {
      localId: mesh.deviceId,
      peerId: remote,
      role: this.role,
      signaling: this.#signaling(),
      configuration: ICE,
      handshakeTimeout: HANDSHAKE_MS[this.role],
    };
    if (this.role === 'answerer') this.#serve(rtc);
    else this.#join(rtc);
  }

  get principal() {
    return this.#auth.principal;
  }

  get remoteApi() {
    return this.#client?.api ?? null;
  }

  #signaling() {
    const base = this.#mesh.signaling(this.remote);
    const fingerprints = this.#fingerprints;
    return {
      send: (message) => {
        fingerprints.sent(message);
        return base.send(message);
      },
      subscribe: (listener) => {
        fingerprints.reset();
        return base.subscribe((message) => {
          fingerprints.received(message);
          listener(message);
        });
      },
      close: () => base.close(),
    };
  }

  #verified() {
    if (this.#closed) return;
    const principal = this.principal;
    if (principal !== null) pin(this.#mesh.pins, this.remote, principal);
    this.emit('state', this.connected);
    this.#hostedLink.kick();
  }

  #resetAuth() {
    this.#auth.reset();
    this.#hostedLink.reset();
    this.#transfer.close();
  }

  #serve(rtc) {
    const host = new MetacomPeer({ rtc });
    host.register('auth', this.#authApi());
    host.register('pairing', this.#pairingApi());
    host.register('sync', this.#syncApi());
    this.#fileLink.serve(host);
    this.#hostedLink.serve(host);
    this.#transfer.serve(host);
    host.on('connect', () => {
      this.#resetAuth();
      this.#setConnected(true);
    });
    host.on('disconnect', () => {
      this.#resetAuth();
      this.#setConnected(false);
    });
    host.on('error', (error) => this.emit('error', error));
    this.#host = host;
    host.open().catch((error) => this.emit('error', error));
  }

  #authApi() {
    const auth = this.#auth;
    return {
      exchange: (args) => auth.exchange(args),
      finish: async (args) => {
        const done = await auth.finish(args);
        this.#verified();
        return done;
      },
    };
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

  async #authenticate() {
    const auth = this.#auth;
    const api = this.#client.api.auth;
    if (!api) return;
    await auth.run({ exchange: api.exchange, finish: api.finish });
    this.#verified();
  }

  #join(rtc) {
    const client = Metacom.create(this.remote, { transport: 'webrtc', rtc });
    this.#client = client;
    client.on('open', () => {
      this.#joined().catch((error) => this.emit('error', error));
    });
    client.on('close', () => {
      this.#resetAuth();
      this.#setConnected(false);
    });
    client.on('error', (error) => this.emit('error', error));
    client.open().catch(() => {});
  }

  async #joined() {
    const client = this.#client;
    await client.load(...LINK_UNITS);
    if (this.#closed) return;
    const { pairing, sync } = client.api;
    addListener(pairing, 'message', this.#onPairing);
    addListener(sync, 'message', this.#onSync);
    this.#fileLink.join(client);
    this.#hostedLink.join(client);
    this.#transfer.join(client);
    this.#setConnected(true);
    await this.#authenticate();
  }

  #setConnected(connected) {
    if (this.#closed || this.connected === connected) return;
    this.connected = connected;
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
    this.#auth.reset();
    this.#host?.close();
    this.#client?.close();
    this.connected = false;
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

  constructor(app) {
    super();
    this.#app = app;
    this.local = null;
    this.pins = new Map();
    this.cache = createMembershipCache({ max: CACHE_USERS });
    this.peers = new Map();
    this.isLeader = false;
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

  #lead() {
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
    this.emit('peers');
  }

  #reconcile() {
    for (const link of this.#links.values()) {
      const entry = this.peers.get(link.remote);
      const isGone = !entry || !isOnline(entry);
      if (!isGone || link.connected || this.#routes.has(link.remote)) continue;
      link.close();
      this.#links.delete(link.remote);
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

  authenticate({ challenge, expect }) {
    const purpose = 'peer';
    return this.#app.identity.authenticate({ challenge, expect, purpose });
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

  async #connect(remote, role) {
    if (!isDeviceId(remote) || remote === this.deviceId) return;
    if (this.#links.has(remote) || this.#pending.has(remote)) return;
    if (this.#links.size + this.#pending.size >= LINK_LIMIT) return;
    const pending = this.#pending;
    const lifetime = this.#lifetime;
    pending.add(remote);
    try {
      await this.identify();
      if (lifetime.signal.aborted || !this.local) return;
      const link = new PeerLink(this, remote, role);
      link.on('state', () => this.emit('links'));
      link.on('error', (error) => this.emit('error', error));
      this.#links.set(remote, link);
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
    const listeners = this.#listeners.get(message.source);
    const isWaiting = !listeners || listeners.size === 0;
    if (isWaiting) return this.isLeader && this.#hold(message);
    for (const listener of listeners) listener(message);
    return true;
  }

  stop() {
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

export { Mesh };
