import { isCount, hasExactKeys } from './canonical.js';
import { MAX_CHUNK, MAX_CHUNKS, TAG_BYTES } from './file-manifest.js';
import { timeFor } from './file-swarm.js';

const PEER = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const LABEL = 'xxii:file:1';
const RENEW_MS = 12000;
const REFUSED_MS = 60000;
const OPEN_MS = 18000;
const TRANSFER_MS = 8000;
const RETRIES = [500, 1000, 2000, 4000];
const MAX_SIGNALS = 64;
const MAX_UPLOADS = 3;
const MAX_WAITING = 4;
const FRAME = 16 * 1024;
const HEADER = 3;
const HIGH = 16 * FRAME;
const HAVE = 2;
const TAKING = 3;
const GET = 4;
const STOP = 5;
const MISS = 6;
const DATA = 7;

const isPeer = (id) => typeof id === 'string' && PEER.test(id);
const isText = (text, max) => typeof text === 'string' && text.length <= max;

const validSignal = (message) => {
  const { description, candidate } = message;
  if (message.protocol !== 'metacom:rtc' || message.version !== 1) return false;
  if (Object.keys(message).length !== 6) return false;
  if (description !== undefined) {
    if (!hasExactKeys(description, ['type', 'sdp'])) return false;
    const { type, sdp } = description;
    return (
      ['offer', 'answer'].includes(type) &&
      isText(sdp, 65536) &&
      sdp.length > 0 &&
      !/^m=(?!application )/m.test(sdp)
    );
  }
  const keys = ['candidate', 'sdpMid', 'sdpMLineIndex'];
  if (Object.hasOwn(candidate ?? {}, 'usernameFragment')) {
    keys.push('usernameFragment');
  }
  if (!hasExactKeys(candidate, keys)) return false;
  const { sdpMid, sdpMLineIndex, usernameFragment } = candidate;
  return (
    isText(candidate.candidate, 2048) &&
    (sdpMid === null || isText(sdpMid, 64)) &&
    (sdpMLineIndex === null || isCount(sdpMLineIndex, 65535)) &&
    isText(usernameFragment ?? '', 256)
  );
};

const stateOf = ({ full, indices }, count) => {
  const bits = new Uint8Array(1 + Math.ceil(count / 8));
  bits[0] = Number(full);
  for (const index of indices) bits[1 + (index >> 3)] |= 1 << (index % 8);
  return bits;
};

const readState = (bits, count) => {
  if (bits.length !== 1 + Math.ceil(count / 8) || bits[0] > 1) return null;
  const indices = [];
  for (let i = 0; i < (bits.length - 1) * 8; i++) {
    if (!(bits[1 + (i >> 3)] & (1 << (i % 8)))) continue;
    if (i >= count) return null;
    indices.push(i);
  }
  return { full: bits[0] === 1, indices };
};

const frameOf = (type, index, bytes) => {
  const frame = new Uint8Array(HEADER + (bytes?.length ?? 0));
  frame[0] = type;
  frame[1] = index >> 8;
  frame[2] = index;
  if (bytes) frame.set(bytes, HEADER);
  return frame;
};

const createTransfer = (options, id, channel, ready, fail, drop) => {
  const { swarm, count, sizes, timers, now, uploads } = options;
  const requests = [];
  let upload = null;
  let last = null;
  let opened = false;
  let joined = false;
  let closed = false;
  let since = now();
  let frames = 0;
  let controls = 0;

  const send = (frame) => {
    if (closed) return;
    try {
      if (channel.bufferedAmount > HIGH + FRAME * 2) return void fail();
      channel.send(frame.buffer);
    } catch {
      fail();
    }
  };

  const announce = ({ have, taking }) => {
    if (!opened || closed) return;
    if (isCount(have, count - 1)) send(frameOf(HAVE, have));
    else if (isCount(taking, count - 1)) send(frameOf(TAKING, taking));
  };

  const ask = () => {
    const first = requests[0];
    if (!first) return;
    first.timer = timers.setTimeout(fail, timeFor(first.size, TRANSFER_MS));
    send(frameOf(GET, first.index));
  };

  const get = async (index, signal) => {
    signal?.throwIfAborted();
    if (closed || requests.length >= MAX_WAITING) return null;
    if (!isCount(index, count - 1)) return null;
    const size = sizes(index);
    if (!size || !isCount(size, MAX_CHUNK + TAG_BYTES)) return null;
    const { promise, resolve, reject } = Promise.withResolvers();
    const request = { index, size, offset: 0, bytes: null, signal, resolve };
    request.stop = () => {
      reject(signal.reason);
      request.bytes = null;
      if (requests[0] === request) send(frameOf(STOP, index));
      else requests.splice(requests.indexOf(request), 1);
    };
    signal?.addEventListener('abort', request.stop, { once: true });
    requests.push(request);
    if (requests.length === 1) ask();
    return promise;
  };

  const finish = (request, bytes) => {
    timers.clearTimeout(request.timer);
    request.signal?.removeEventListener('abort', request.stop);
    request.resolve(bytes);
  };

  const receive = (type, index, frame) => {
    const request = requests[0];
    if (request?.index !== index) return void drop();
    const { size, offset, signal } = request;
    if (type === DATA) {
      const data = frame.subarray(HEADER);
      if (!data.length || offset + data.length > size) return void drop();
      if (!signal?.aborted) {
        request.bytes ??= new Uint8Array(size);
        request.bytes.set(data, offset);
      }
      request.offset += data.length;
      if (request.offset < size) return;
    } else if (offset && !signal?.aborted) {
      return void drop();
    }
    finish(requests.shift(), request.bytes);
    ask();
  };

  const end = () => {
    if (!upload) return;
    timers.clearTimeout(upload.timer);
    upload = null;
    const slot = uploads.indexOf(start);
    if (slot < 0) return;
    uploads.splice(slot, 1);
    const next = uploads[MAX_UPLOADS - 1];
    if (slot < MAX_UPLOADS && next) queueMicrotask(next);
  };

  const pump = () => {
    if (!upload?.bytes) return;
    const { index, bytes } = upload;
    while (channel.bufferedAmount < HIGH) {
      const from = upload.offset;
      const part = bytes.subarray(from, from + FRAME - HEADER);
      upload.offset += part.length;
      send(frameOf(DATA, index, part));
      if (!upload || upload.offset === bytes.length) return void end();
    }
  };

  function start() {
    if (!upload || upload.bytes) return;
    if (uploads.indexOf(start) >= MAX_UPLOADS) return;
    const { index } = upload;
    const bytes = swarm.serve(index);
    const valid = bytes?.length && bytes.length <= MAX_CHUNK + TAG_BYTES;
    if (!valid || bytes.length !== sizes(index)) {
      send(frameOf(MISS, index));
      return void end();
    }
    upload.bytes = bytes;
    pump();
  }

  const message = ({ data }) => {
    if (closed) return;
    if (!(data instanceof ArrayBuffer) || data.byteLength > FRAME) {
      return void drop();
    }
    const frame = new Uint8Array(data);
    const [type, high, low] = frame;
    if (!joined) {
      const state = readState(frame, count);
      if (!state || !opened) return void drop();
      joined = true;
      ready();
      swarm.add(id, { get });
      swarm.receive(id, state);
      return;
    }
    const time = now();
    if (time - since >= 1000) {
      since = time;
      controls = frames = 0;
    }
    if (++frames > 2048) return void drop();
    if (type !== DATA && ++controls > 128) return void drop();
    const index = high * 256 + low;
    if (frame.length < HEADER || index >= count) return void drop();
    if (type !== DATA && frame.length !== HEADER) return void drop();
    if (type === HAVE) return void swarm.receive(id, { have: index });
    if (type === TAKING) return void swarm.receive(id, { taking: index });
    if (type === DATA || type === MISS) return void receive(type, index, frame);
    if (type === STOP) {
      if (last !== index) return void drop();
      last = null;
      if (!upload) return;
      end();
      return void send(frameOf(MISS, index));
    }
    if (type !== GET || upload) return void drop();
    last = index;
    const allowed = timeFor(sizes(index), TRANSFER_MS);
    upload = { index, offset: 0, timer: timers.setTimeout(fail, allowed) };
    uploads.push(start);
    if (uploads.length <= MAX_UPLOADS) start();
  };

  const open = () => {
    if (closed || opened) return;
    opened = true;
    send(stateOf(swarm.state(), count));
  };

  const close = () => {
    closed = true;
    channel.onopen = channel.onclose = channel.onerror = null;
    channel.onmessage = channel.onbufferedamountlow = null;
    channel.close();
    end();
    for (const request of requests.splice(0)) finish(request, null);
    if (joined) swarm.drop(id);
  };

  channel.binaryType = 'arraybuffer';
  channel.bufferedAmountLowThreshold = HIGH / 4;
  channel.onbufferedamountlow = pump;
  channel.onmessage = message;
  channel.onclose = channel.onerror = fail;
  channel.onopen = open;
  if (channel.readyState === 'open') queueMicrotask(open);
  return { announce, close };
};

const createPeer = (options, id) => {
  const { api, room, peer, timers, Connection, configuration } = options;
  const offerer = peer > id;
  const attempts = new Set();
  let current = null;
  let retry = null;
  let closed = false;

  const stop = () => {
    closed = true;
    timers.clearTimeout(retry);
    current?.close();
  };

  const connect = (generation) => {
    attempts.add(generation);
    let pc = null;
    let transfer = null;
    let serial = Promise.resolve();
    let described = false;
    let signals = 0;
    let ready = false;
    const controller = new AbortController();
    const candidates = [];
    const timer = timers.setTimeout(fail, OPEN_MS);
    const active = () => current?.generation === generation;

    function close() {
      if (!active()) return;
      current = null;
      controller.abort();
      timers.clearTimeout(timer);
      transfer?.close();
      if (!pc) return;
      pc.onicecandidate = pc.ondatachannel = null;
      pc.onconnectionstatechange = pc.oniceconnectionstatechange = null;
      pc.close();
    }

    function fail() {
      if (!active()) return;
      close();
      const delay = RETRIES[attempts.size - 1];
      if (!offerer || closed || delay === undefined) return;
      retry = timers.setTimeout(() => {
        retry = null;
        start();
      }, delay);
    }

    const opened = () => {
      ready = true;
      timers.clearTimeout(timer);
    };

    const attach = (channel) => {
      const { label, ordered, maxRetransmits, maxPacketLifeTime } = channel;
      const reliable = maxRetransmits === null && maxPacketLifeTime === null;
      if (transfer || label !== LABEL || !ordered || !reliable) {
        channel.close();
        return void stop();
      }
      transfer = createTransfer(options, id, channel, opened, fail, stop);
    };

    const queue = (task) => {
      serial = serial.then(() => active() && task()).catch(fail);
    };

    const send = async (data) => {
      const route = { protocol: 'metacom:rtc', version: 1, source: peer };
      const message = { ...route, target: id, generation, ...data };
      const args = { room, from: peer, to: id, message };
      const call = api.signal(args, { signal: controller.signal });
      const sent = await call.catch(() => false);
      if (!sent && !ready) fail();
    };

    const describe = async () => {
      const local = await (offerer ? pc.createOffer() : pc.createAnswer());
      if (!active()) return;
      await pc.setLocalDescription(local);
      if (!active()) return;
      const { type, sdp } = pc.localDescription;
      await send({ description: { type, sdp } });
    };

    const receive = async ({ description, candidate }) => {
      if (!description) {
        if (described) await pc.addIceCandidate(candidate);
        else candidates.push(candidate);
        return;
      }
      if (described) return;
      const expected = offerer ? 'answer' : 'offer';
      if (description.type !== expected) return void stop();
      await pc.setRemoteDescription(description);
      described = true;
      for (const item of candidates) {
        if (!active()) return;
        await pc.addIceCandidate(item);
      }
      candidates.length = 0;
      if (!offerer && active()) await describe();
    };

    const signal = (message) => {
      if (++signals > MAX_SIGNALS) return void stop();
      queue(() => receive(message));
    };
    const check = () => {
      const states = [pc.connectionState, pc.iceConnectionState];
      if (states.includes('failed') || states.includes('closed')) fail();
    };
    const announce = (msg) => transfer?.announce(msg);
    current = { generation, close, signal, announce };
    try {
      pc = new Connection(configuration);
      pc.onconnectionstatechange = pc.oniceconnectionstatechange = check;
      pc.ondatachannel = ({ channel }) => attach(channel);
      pc.onicecandidate = ({ candidate }) => {
        if (!candidate) return;
        const value = candidate.toJSON?.() ?? candidate;
        queue(() => send({ candidate: value }));
      };
      if (!offerer) return;
      attach(pc.createDataChannel(LABEL, { ordered: true }));
      queue(describe);
    } catch {
      fail();
    }
  };

  function start() {
    if (closed || current || retry !== null) return;
    if (!offerer || !options.online()) return;
    if (attempts.size <= RETRIES.length) connect(crypto.randomUUID());
  }

  const signal = (message) => {
    if (closed) return;
    const { generation } = message;
    if (current && current.generation !== generation) return;
    if (!current && (offerer || attempts.has(generation))) return;
    if (!isPeer(generation) || !validSignal(message)) return void stop();
    if (!current) {
      if (attempts.size > RETRIES.length) return;
      if (message.description?.type !== 'offer') return;
      connect(generation);
    }
    current?.signal(message);
  };

  const announce = (message) => current?.announce(message);
  const drop = () => current && stop();
  return { start, stop, drop, signal, announce };
};

const createSwarmLink = (options) => {
  const { api, room, swarm, count, right, client, relayOnly } = options;
  const { timers = globalThis, now = Date.now } = options;
  const peer = options.peer ?? crypto.randomUUID();
  const host = options.host ?? globalThis.location?.hostname;
  const Connection = options.RTCPeerConnection ?? globalThis.RTCPeerConnection;
  const links = new Map();
  const configuration = { iceServers: [] };
  const uploads = [];
  const { token, chat, operation } = right;
  const access = token !== undefined ? { token } : { chat, operation };
  let closed = false;
  let joined = false;
  let timer = null;
  let pending = null;
  const online = () => joined && !closed;
  const rtc = { peer, timers, now, Connection, configuration, uploads, online };
  const settings = { ...options, ...rtc };

  const reconcile = (peers) => {
    for (const [id, link] of links) {
      if (peers.includes(id)) continue;
      links.delete(id);
      link.stop();
    }
    for (const id of peers) {
      if (id === peer) continue;
      if (!links.has(id)) links.set(id, createPeer(settings, id));
      links.get(id).start();
    }
  };

  const listed = (peers) =>
    Array.isArray(peers) &&
    peers.length <= 14 &&
    peers.includes(peer) &&
    peers.every(isPeer);

  const onPeers = (event) => {
    if (closed || event?.room !== room) return;
    const { peers } = event;
    if (Array.isArray(peers) && !peers.length) {
      if (pending) pending.again = true;
      else renew();
      return;
    }
    if (!listed(peers)) return;
    if (pending) pending.peers = peers;
    if (joined) reconcile(peers);
  };

  const onSignal = (event) => {
    const message = event?.message;
    if (closed || event?.room !== room || message?.target !== peer) return;
    const link = links.get(message.source);
    if (joined && link) return void link.signal(message);
    if (!pending || pending.signals.length >= MAX_SIGNALS) return;
    if (!isPeer(message.source) || !isPeer(message.generation)) return;
    if (validSignal(message)) pending.signals.push(message);
  };

  const refused = () => {
    joined = false;
    reconcile([]);
    timer = timers.setTimeout(renew, REFUSED_MS);
  };

  async function renew() {
    if (closed || pending) return;
    timers.clearTimeout(timer);
    const controller = new AbortController();
    pending = { controller, signals: [], again: false };
    const { signal } = controller;
    const args = { room, peer, host, source: swarm.state().full, ...access };
    const call = api.announce(args, { signal, timeout: 10000 });
    const result = await call.catch(() => undefined);
    if (signal.aborted) return;
    const { peers, signals, again } = pending;
    pending = null;
    joined = result !== undefined;
    if (joined) {
      if (!listed(result?.peers)) return void refused();
      configuration.iceServers = result.iceServers ?? configuration.iceServers;
      reconcile(peers ?? result.peers);
      for (const item of signals) links.get(item.source)?.signal(item);
    }
    timer = timers.setTimeout(renew, again ? 0 : RENEW_MS);
  }

  const offline = () => {
    pending?.controller.abort();
    pending = null;
    joined = false;
    timers.clearTimeout(timer);
  };
  const status = ({ connected }) => (connected ? renew() : offline());
  const listen = (method) => {
    api[method]('peers', onPeers);
    api[method]('signal', onSignal);
    client?.[method]('open', renew);
    client?.[method]('close', offline);
    client?.[method]('status', status);
  };
  function close() {
    if (closed) return;
    closed = true;
    offline();
    listen('off');
    uploads.length = 0;
    reconcile([]);
    api.leave({ room, peer }).catch(() => {});
  }

  const announce = (message) => {
    for (const link of links.values()) link.announce(message);
  };
  const drop = (id) => links.get(id)?.drop();
  if (relayOnly || !Connection || !count || !isCount(count, MAX_CHUNKS)) {
    closed = true;
  } else {
    listen('on');
    renew();
  }
  return { announce, drop, close };
};

export { createSwarmLink };
