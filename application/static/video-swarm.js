import { Metacom, MetacomPeer } from './metacom.js';
import { CONTROL, createPeerTransferLink } from './peer-transfer-link.js';
import { hexOf } from './hash.js';
import { protectionBoard } from './protection-board.js';
import { VideoPieces, checkedManifest, hasPart } from './video-pieces.js';
import { MAX_PIECES, POSTER_INDEX, videoClient } from './video-pieces.js';

const HEARTBEAT_MS = 8000;
const encoder = new TextEncoder();
const PIECE_WAIT_MS = 30000;
const RETRY_MS = 500;
const MAX_FAILURES = 5;
const PEER_POLICY = { session: 'off' };
const MAX_SIGNALS = 80;

const partIndex = (index) =>
  index === POSTER_INDEX ||
  (Number.isInteger(index) && index >= 0 && index < MAX_PIECES);

class VideoLink {
  constructor(swarm, peer) {
    this.swarm = swarm;
    this.peer = peer;
    this.route = { deviceId: crypto.randomUUID() };
    this.full = false;
    this.indices = new Set();
    this.missing = new Set();
    this.failures = new Map();
    this.held = [];
    this.pending = false;
    this.ready = false;
    this.closed = false;
    this.stopProtection = null;
    this.transfer = createPeerTransferLink({
      protect: PEER_POLICY.session !== 'off',
      principal: () => (this.ready && !this.closed ? this.route : null),
      browser: () => this.worker,
      report: () => this.close(),
      openResource: (input, worker) => {
        const { pieces } = swarm;
        if (input?.kind !== 'video' || input.id !== pieces.id) return null;
        return pieces.offer(input.index, worker);
      },
      onRead: (length) => {
        swarm.uploaded += length;
        swarm.changed();
      },
    });
    this.onRequest = (frame) => {
      if (frame.device === this.route.deviceId) {
        this.transfer.request(frame).catch(() => this.close());
      }
    };
    this.onCancel = (frame) => {
      if (frame.device === this.route.deviceId) this.transfer.cancel(frame);
    };
  }

  get protectionKey() {
    return `swarm:${this.peer}`;
  }

  async open() {
    const { swarm, peer } = this;
    const localId = swarm.peer;
    this.worker = await videoClient();
    await this.worker.load(CONTROL);
    if (this.closed) return;
    this.worker.api[CONTROL].on('request', this.onRequest);
    this.worker.api[CONTROL].on('cancel', this.onCancel);
    const signaling = {
      send: (message) => swarm.sendSignal(peer, message),
      subscribe: (receive) => {
        this.signal = receive;
        for (const message of this.held.splice(0)) receive(message);
        return () => {
          this.signal = null;
        };
      },
    };
    const role = localId < peer ? 'answerer' : 'offerer';
    const rtc = {
      localId,
      peerId: peer,
      role,
      signaling,
      configuration: { iceServers: swarm.iceServers },
      handshakeTimeout: 18000,
    };
    const key = await crypto.subtle.importKey(
      'raw',
      encoder.encode(swarm.room),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const proof = async (from, to) =>
      hexOf(
        new Uint8Array(
          await crypto.subtle.sign(
            'HMAC',
            key,
            encoder.encode(
              JSON.stringify(['xxii:video:peer:1', swarm.pieces.id, from, to]),
            ),
          ),
        ),
      );
    const [localProof, remoteProof] = await Promise.all([
      proof(localId, peer),
      proof(peer, localId),
    ]);
    if (this.closed) return;
    if (role === 'answerer') {
      const host = new MetacomPeer({ rtc, protection: PEER_POLICY });
      this.host = host;
      host.on('protection', ({ protection }) => {
        const facts = { protection, kind: 'swarm' };
        if (!this.closed) protectionBoard.set(this.protectionKey, facts);
      });
      host.register('swarm', {
        hello: ({ proof }) => {
          if (proof !== remoteProof || this.closed) {
            throw new Error('Invalid watch link');
          }
          this.ready = true;
          return { proof: localProof, state: this.availability() };
        },
        update: (message) => this.receive(message),
      });
      this.transfer.serve(host);
      host.on('disconnect', () => this.close());
      host.on('error', () => this.close());
      await host.open();
      return;
    }
    const options = { transport: 'webrtc', rtc, protection: PEER_POLICY };
    const client = Metacom.create(peer, options);
    this.client = client;
    const board = protectionBoard;
    this.stopProtection = board.watch(this.protectionKey, client, {
      kind: 'swarm',
    });
    client.on('close', () => this.close());
    await client.open();
    await client.load('swarm', CONTROL);
    if (this.closed) return;
    client.api.swarm.on('update', (message) =>
      this.receive(message).catch(() => this.close()),
    );
    const answer = await client.api.swarm.hello({ proof: localProof });
    if (answer?.proof !== remoteProof) throw new Error('Invalid watch peer');
    if (this.closed) return;
    this.transfer.join(client);
    this.ready = true;
    await this.receive(answer.state);
    this.state();
  }

  receiveSignal(message) {
    if (this.signal) this.signal(message);
    else if (this.held.length < MAX_SIGNALS) this.held.push(message);
  }

  send(message) {
    if (!this.ready || this.closed) return;
    if (this.host) this.host.broadcast('swarm/update', message);
    else this.client.api.swarm.update(message).catch(() => this.close());
  }

  availability() {
    const { pieces } = this.swarm;
    const indices = [...pieces.pieces];
    if (pieces.poster) indices.push(POSTER_INDEX);
    return { manifest: pieces.manifest, full: Boolean(pieces.source), indices };
  }

  state() {
    this.send(this.availability());
  }

  canSend(index) {
    return (
      this.ready &&
      !this.pending &&
      !this.missing.has(index) &&
      (this.indices.has(index) || (index !== POSTER_INDEX && this.full))
    );
  }

  async ask(index) {
    this.pending = true;
    try {
      const bytes = await this.swarm.pieces.receive(
        index,
        this.route.deviceId,
        this.worker,
      );
      if (bytes) this.failures.delete(index);
      else this.missing.add(index);
      return bytes;
    } catch {
      this.missing.add(index);
      this.retry(index);
      return null;
    } finally {
      this.pending = false;
      this.swarm.changed();
    }
  }

  retry(index) {
    const failures = (this.failures.get(index) ?? 0) + 1;
    this.failures.set(index, failures);
    if (failures >= MAX_FAILURES) return;
    setTimeout(() => {
      if (this.closed) return;
      this.missing.delete(index);
      this.swarm.changed();
    }, RETRY_MS);
  }

  async receive(message) {
    if (!this.ready || this.closed) return false;
    if (partIndex(message?.index)) {
      this.indices.add(message.index);
      this.missing.delete(message.index);
    } else {
      if (
        !Array.isArray(message?.indices) ||
        message.indices.length > MAX_PIECES + 1
      ) {
        return false;
      }
      this.full = message.full === true;
      this.indices = new Set(message.indices.filter(partIndex));
      this.missing.clear();
      if (message.manifest) await this.swarm.acceptManifest(message.manifest);
    }
    this.swarm.changed();
    return true;
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.worker?.api[CONTROL]?.off('request', this.onRequest);
    this.worker?.api[CONTROL]?.off('cancel', this.onCancel);
    this.transfer.close();
    this.stopProtection?.();
    protectionBoard.remove(this.protectionKey);
    this.client?.close();
    this.host?.close();
    this.swarm.links.delete(this.peer);
    this.swarm.changed();
  }
}

class VideoSwarm {
  constructor({
    room,
    id,
    source = null,
    manifest = null,
    poster = null,
    update = () => {},
  }) {
    this.room = room;
    this.peer = crypto.randomUUID();
    this.pieces = new VideoPieces(id, source, { room });
    this.seed = manifest;
    this.seedPoster = poster;
    this.update = update;
    this.links = new Map();
    this.signals = new Map();
    this.waiters = new Set();
    this.inflight = new Map();
    this.iceServers = [];
    this.received = 0;
    this.uploaded = 0;
    this.lastPeer = '';
    this.closed = false;
    this.stopProtection = null;
    this.onSignal = (event) => {
      if (event.room !== this.room || event.message.target !== this.peer) {
        return;
      }
      const { source } = event.message;
      if (this.joined) {
        this.connect(source).receiveSignal(event.message);
      } else {
        const pending = this.signals.get(source) ?? [];
        if (pending.length < MAX_SIGNALS) pending.push(event.message);
        this.signals.set(source, pending);
      }
    };
    this.onPeers = ({ room, peers }) => {
      if (room === this.room && this.joined) this.reconcile(peers);
    };
  }

  async start({ thumbnail = false, offline = false } = {}) {
    if (this.seed) {
      await this.pieces.install(this.seed);
      if (this.seed.details?.poster && !this.pieces.poster) {
        const bytes = await this.seedPoster?.arrayBuffer();
        await this.pieces.put(POSTER_INDEX, bytes);
        if (!this.pieces.poster) {
          throw new Error('The video thumbnail could not be stored.');
        }
      }
      this.seedPoster = null;
    } else {
      await this.pieces.restore().catch(() => {});
    }
    if (this.closed || offline || (thumbnail && this.pieces.poster)) return;
    this.changed();
    const url = location.origin.replace(/^http/, 'ws');
    this.client = Metacom.create(url);
    this.stopProtection = protectionBoard.watch('signal', this.client);
    try {
      await this.client.open();
    } catch (error) {
      if (this.closed) return;
      throw error;
    }
    if (this.closed) {
      this.client.close();
      return;
    }
    await this.client.load('video');
    if (this.closed) return;
    this.api = this.client.api.video;
    this.api.on('signal', this.onSignal);
    this.api.on('peers', this.onPeers);
    await this.announce();
    if (this.closed) return;
    this.timer = setInterval(() => {
      this.announce().catch(() => {});
    }, HEARTBEAT_MS);
  }

  async announce() {
    const { peer, room } = this;
    const result = await this.api.announce({
      room,
      peer,
      host: location.hostname,
    });
    if (this.closed) {
      await this.api.leave({ room, peer }).catch(() => {});
      return;
    }
    if (!result) throw new Error('The video swarm is full. Try again shortly.');
    this.iceServers = result.iceServers ?? this.iceServers;
    this.joined = true;
    this.reconcile(result.peers);
    for (const [peer, pending] of this.signals) {
      const link = this.links.get(peer);
      if (!link) continue;
      for (const message of pending) link.receiveSignal(message);
    }
    this.signals.clear();
  }

  reconcile(peers) {
    if (this.closed) return;
    const online = new Set(peers);
    for (const [peer, link] of this.links) {
      if (!online.has(peer)) link.close();
    }
    for (const peer of online) {
      if (peer !== this.peer) this.connect(peer);
    }
  }

  connect(peer) {
    const existing = this.links.get(peer);
    if (existing) return existing;
    const link = new VideoLink(this, peer);
    this.links.set(peer, link);
    queueMicrotask(() => {
      if (!link.closed) link.open().catch(() => link.close());
    });
    return link;
  }

  async sendSignal(to, message) {
    const { room, peer: from } = this;
    await this.api.signal({ room, from, to, message });
  }

  async acceptManifest(value) {
    if (this.pieces.manifest) return;
    const manifest = await checkedManifest(this.pieces.id, value);
    if (!manifest || this.pieces.manifest || this.closed) return;
    await this.pieces.install(manifest);
    for (const link of this.links.values()) link.state();
    this.changed();
  }

  changed() {
    for (const wake of this.waiters) wake();
    this.waiters.clear();
    this.update(this);
  }

  wait(deadline) {
    const time = Math.max(0, deadline - Date.now());
    return new Promise((resolve) => {
      let timer = null;
      const wake = () => {
        clearTimeout(timer);
        this.waiters.delete(wake);
        resolve();
      };
      timer = setTimeout(wake, time);
      this.waiters.add(wake);
    });
  }

  get(index) {
    if (!hasPart(this.pieces.manifest, index)) {
      return Promise.reject(new Error('Invalid video piece.'));
    }
    if (this.inflight.has(index)) return this.inflight.get(index);
    const task = this.fetch(index).finally(() => this.inflight.delete(index));
    this.inflight.set(index, task);
    return task;
  }

  async getPoster() {
    const deadline = Date.now() + PIECE_WAIT_MS;
    while (!this.closed && !this.pieces.manifest && Date.now() < deadline) {
      await this.wait(deadline);
    }
    if (this.closed || !this.pieces.manifest?.details?.poster) return null;
    return this.get(POSTER_INDEX);
  }

  async fetch(index) {
    const local = await this.pieces.get(index);
    if (local) return local;
    const deadline = Date.now() + PIECE_WAIT_MS;
    while (!this.closed && Date.now() < deadline) {
      const sources = [...this.links.values()];
      const start = sources.findIndex(({ peer }) => peer === this.lastPeer) + 1;
      const ordered = [...sources.slice(start), ...sources.slice(0, start)];
      const link = ordered.find((source) => source.canSend(index));
      if (!link) {
        await this.wait(deadline);
        continue;
      }
      this.lastPeer = link.peer;
      const bytes = await link.ask(index);
      if (this.closed) break;
      if (!bytes) continue;
      this.received += bytes.byteLength;
      if (this.pieces.has(index)) {
        for (const other of this.links.values()) {
          other.send({ index });
        }
      }
      this.changed();
      return bytes;
    }
    throw new Error('Waiting for a peer with this part of the video.');
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.timer);
    this.stopProtection?.();
    this.api?.off('signal', this.onSignal);
    this.api?.off('peers', this.onPeers);
    if (this.api) {
      this.api
        .leave({ room: this.room, peer: this.peer })
        .catch(() => {})
        .finally(() => this.client.close());
    } else {
      this.client?.close();
    }
    for (const link of this.links.values()) link.close();
    this.signals.clear();
    this.changed();
  }
}

export { VideoSwarm };
