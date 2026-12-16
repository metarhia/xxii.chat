'use strict';

class RtcTarget {
  listeners = new Map();

  addEventListener(name, listener) {
    const listeners = this.listeners.get(name) ?? [];
    if (!listeners.includes(listener)) listeners.push(listener);
    this.listeners.set(name, listeners);
  }

  removeEventListener(name, listener) {
    const listeners = this.listeners.get(name) ?? [];
    const index = listeners.indexOf(listener);
    if (index !== -1) listeners.splice(index, 1);
  }

  dispatch(name, data = {}) {
    const listeners = this.listeners.get(name) ?? [];
    for (const listener of listeners.slice()) listener(data);
  }
}

const HEADER_BYTES = 16;
const MAGIC = [0x4d, 0x43, 1];
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const readId = (bytes) => new DataView(bytes.buffer).getUint32(4);

const writeId = (bytes, id) => new DataView(bytes.buffer).setUint32(4, id);

const isFrame = (bytes) =>
  bytes.length >= HEADER_BYTES && MAGIC.every((byte, i) => bytes[i] === byte);

const bytesOf = (data) => {
  if (ArrayBuffer.isView(data)) {
    const { buffer, byteOffset, byteLength } = data;
    return new Uint8Array(buffer, byteOffset, byteLength).slice();
  }
  return new Uint8Array(data.slice(0));
};

const textFrame = (id, text) => {
  const body = encoder.encode(text);
  const frame = new Uint8Array(HEADER_BYTES + body.length);
  frame.set(MAGIC);
  const view = new DataView(frame.buffer);
  view.setUint32(4, id);
  view.setUint32(8, body.length);
  frame.set(body, HEADER_BYTES);
  return frame;
};

const textOf = (bytes) => {
  if (!isFrame(bytes) || bytes[3] !== 0) return null;
  const length = new DataView(bytes.buffer).getUint32(8);
  const body = bytes.subarray(HEADER_BYTES);
  return body.length === length ? decoder.decode(body) : null;
};

class RtcMockChannel extends RtcTarget {
  label = 'metacom';
  ordered = true;
  maxRetransmits = null;
  maxPacketLifeTime = null;
  readyState = 'connecting';
  bufferedAmount = 0;
  bufferedAmountLowThreshold = 0;
  other = null;
  sentId = 0;
  shift = 0;
  inbox = [];

  open() {
    if (this.readyState !== 'connecting') return;
    this.readyState = 'open';
    this.dispatch('open');
  }

  send(data) {
    if (this.readyState !== 'open') throw new Error('Channel closed');
    if (typeof data === 'string') return void this.#transmit(data);
    const bytes = bytesOf(data);
    if (isFrame(bytes)) {
      const id = readId(bytes) + this.shift;
      writeId(bytes, id);
      this.sentId = id;
    }
    this.#transmit(bytes);
  }

  inject(text) {
    if (this.readyState !== 'open') throw new Error('Channel closed');
    this.shift++;
    this.sentId++;
    this.#transmit(textFrame(this.sentId, text));
  }

  received() {
    return this.inbox.map(textOf).filter((text) => text !== null);
  }

  #transmit(data) {
    queueMicrotask(() => {
      const { other } = this;
      if (other?.readyState !== 'open') return;
      if (typeof data !== 'string') other.inbox.push(data);
      other.dispatch('message', { data });
    });
  }

  close() {
    if (this.readyState === 'closed') return;
    this.readyState = 'closed';
    this.dispatch('close');
    this.other?.close();
  }
}

const fingerprintOf = (id) => {
  const digest = Number(id).toString(16).padStart(4, '0').toUpperCase();
  return `sha-256 ${digest.slice(0, 2)}:${digest.slice(2)}:AA`;
};

class RtcMockPeer extends RtcTarget {
  static peers = new Map();
  static sequence = 0;
  id = `${++RtcMockPeer.sequence}`;
  offered = false;
  channel = null;
  candidates = [];
  transceivers = [];
  candidateTypes = ['host', 'host'];
  connectionState = 'new';
  iceConnectionState = 'new';
  sctp = {
    maxMessageSize: 65536,
    transport: { iceTransport: new RtcTarget() },
  };

  constructor() {
    super();
    RtcMockPeer.peers.set(this.id, this);
  }

  createDataChannel() {
    this.offered = true;
    this.channel = new RtcMockChannel();
    return this.channel;
  }

  getTransceivers() {
    return this.transceivers;
  }

  async createOffer() {
    return { type: 'offer', sdp: this.id };
  }

  async createAnswer() {
    return { type: 'answer', sdp: this.id };
  }

  async getStats() {
    const [local, remote] = this.candidateTypes;
    const pair = { localCandidateId: 'l', remoteCandidateId: 'r' };
    return new Map([
      ['t', { type: 'transport', selectedCandidatePairId: 'p' }],
      ['p', { type: 'candidate-pair', ...pair }],
      ['l', { type: 'local-candidate', candidateType: local }],
      ['r', { type: 'remote-candidate', candidateType: remote }],
    ]);
  }

  async setLocalDescription(value) {
    const sdp = `${this.id}\na=fingerprint:${fingerprintOf(this.id)}`;
    const description = { type: value.type, sdp };
    this.localDescription = { ...description, toJSON: () => description };
  }

  async setRemoteDescription(value) {
    this.remoteDescription = value;
    if (value.type === 'offer') {
      const remoteId = value.sdp.split('\n')[0].trim();
      const remote = RtcMockPeer.peers.get(remoteId);
      this.channel = new RtcMockChannel();
      this.channel.other = remote.channel;
      remote.channel.other = this.channel;
      this.dispatch('datachannel', { channel: this.channel });
      return;
    }
    this.channel.open();
    this.channel.other?.open();
  }

  async addIceCandidate(candidate) {
    this.candidates.push(candidate);
  }

  close() {
    this.connectionState = 'closed';
    this.channel?.close();
    RtcMockPeer.peers.delete(this.id);
  }
}

module.exports = { RtcMockPeer, RtcMockChannel, fingerprintOf };
