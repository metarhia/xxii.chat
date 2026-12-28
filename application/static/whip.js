import { generateUUID, isLoopback } from './metautil.js';
import { readJson, writeJson } from './view.js';
import { formatDecimal, t } from './locale.js';
import { preferences } from './preferences.js';

const STORAGE_KEY = 'xxii:destinations';
const DESTINATIONS_EVENT = 'xxii:destinations-changed';
const NAME_LENGTH = 48;
const MIN_BITRATE = 1000000;
const MAX_BITRATE = 20000000;
const DEFAULT_BITRATE = 6000000;
const MAX_ENABLED = 2;
const limitText = () => t('stream.limit', { count: MAX_ENABLED });
const MAX_FRAMERATE = 30;
const GATHER_START_MS = 30000;
const GATHER_MS = 4000;
const CONNECT_MS = 15000;
const POST_MS = 10000;
const DELETE_MS = 5000;
const HEALTH_MS = 2000;
const LOST_MS = 5000;
const WARM_MS = 6000;
const RETRY_DELAYS = [2000, 5000, 10000];
const MAX_ATTEMPTS = 5;
const LOSS_LIMIT = 5;
const FPS_LIMIT = 20;
const RETRY_STATUSES = [408, 429];
const VIDEO_ORDER = ['video/h264', 'video/vp8'];
const AUDIO_ORDER = ['audio/opus'];

const STATUS_TEXT = {
  400: 'stream.status.400',
  401: 'stream.status.401',
  403: 'stream.status.403',
  404: 'stream.status.404',
  405: 'stream.status.405',
  409: 'stream.status.409',
  415: 'stream.status.415',
};

const RELAY_ERRORS = {
  'stream/refused': 'stream.error.refused',
  'stream/forbidden': 'stream.status.403',
  'stream/rate': 'stream.error.rate',
  'stream/failed': 'stream.error.unreachable',
};
const RELAY_FINAL = ['stream/refused', 'stream/forbidden'];

const PROBLEMS = {
  name: () => t('stream.problem.name', { count: NAME_LENGTH }),
  url: () => t('stream.problem.url'),
  token: () => t('stream.problem.token'),
  bitrate: () => t('stream.problem.bitrate'),
};

class WhipError extends Error {
  constructor(message, status = 0, statusText = '', isFinal = false) {
    super(message);
    this.status = status;
    this.statusText = statusText;
    this.isFinal = isFinal;
  }
}

const isText = (value) => typeof value === 'string';

const isEndpointUrl = (text) => {
  if (!isText(text)) return false;
  let url;
  try {
    url = new URL(text);
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  if (url.protocol === 'https:') return true;
  return url.protocol === 'http:' && isLoopback(url.hostname);
};

const bitrateOf = (value) => {
  if (value === undefined) return DEFAULT_BITRATE;
  const isNumber = typeof value === 'number' && Number.isFinite(value);
  const isInRange = value >= MIN_BITRATE && value <= MAX_BITRATE;
  return isNumber && isInRange ? Math.round(value) : 0;
};

const problemOf = (raw) => {
  if (!raw || typeof raw !== 'object') return PROBLEMS.name();
  const name = isText(raw.name) ? raw.name.trim() : '';
  if (!name || name.length > NAME_LENGTH) return PROBLEMS.name();
  if (!isEndpointUrl(raw.url)) return PROBLEMS.url();
  if (raw.token !== undefined && !isText(raw.token)) return PROBLEMS.token();
  if (!bitrateOf(raw.bitrate)) return PROBLEMS.bitrate();
  return '';
};

const destinationOf = (raw) => {
  if (problemOf(raw) || !isText(raw.id) || !raw.id) return null;
  const { id, name, url, token = '' } = raw;
  const bitrate = bitrateOf(raw.bitrate);
  const enabled = raw.enabled === true;
  return { id, name: name.trim(), url, token, bitrate, enabled };
};

const destinationsOf = (raw) => {
  const list = Array.isArray(raw) ? raw : [];
  const ids = new Set();
  const result = [];
  let enabled = 0;
  for (const item of list) {
    const destination = destinationOf(item);
    if (!destination || ids.has(destination.id)) continue;
    ids.add(destination.id);
    if (destination.enabled && ++enabled > MAX_ENABLED) {
      destination.enabled = false;
    }
    result.push(destination);
  }
  return result;
};

const emptyDestination = () => ({
  id: generateUUID(),
  enabled: false,
  name: '',
  url: '',
  token: '',
  bitrate: DEFAULT_BITRATE,
});

const canEnable = (destinations, id) => {
  const others = destinations.filter((item) => item.id !== id);
  return others.filter((item) => item.enabled).length < MAX_ENABLED;
};

const putDestination = (destinations, destination) => {
  const { id } = destination;
  const isKnown = destinations.some((item) => item.id === id);
  if (!isKnown) return destinations.concat(destination);
  return destinations.map((item) => (item.id === id ? destination : item));
};

const readDestinations = (storage = preferences) =>
  destinationsOf(readJson(storage, STORAGE_KEY));

const writeDestinations = (destinations, storage = preferences) =>
  writeJson(storage, STORAGE_KEY, destinations);

const sameDestinations = (left, right) =>
  JSON.stringify(left) === JSON.stringify(right);

const saveDestinations = (previous, destinations) => {
  const isSaved = writeDestinations(destinations);
  if (isSaved && !sameDestinations(previous, destinations)) {
    globalThis.dispatchEvent(new Event(DESTINATIONS_EVENT));
  }
  return isSaved;
};

const rankOf = (codec, order) => {
  const index = order.indexOf(codec.mimeType.toLowerCase());
  return index === -1 ? order.length : index;
};

const orderCodecs = (codecs, kind) => {
  const order = kind === 'video' ? VIDEO_ORDER : AUDIO_ORDER;
  const ranked = codecs.map((codec, index) => ({
    codec,
    index,
    rank: rankOf(codec, order),
  }));
  ranked.sort((a, b) => a.rank - b.rank || a.index - b.index);
  return ranked.map(({ codec }) => codec);
};

const splitLinks = (header) => {
  const parts = [];
  let current = '';
  let isQuoted = false;
  let isBracketed = false;
  for (const char of header) {
    if (char === '"' && !isBracketed) isQuoted = !isQuoted;
    if (char === '<' && !isQuoted) isBracketed = true;
    if (char === '>' && !isQuoted) isBracketed = false;
    const isSplit = char === ',' && !isQuoted && !isBracketed;
    if (isSplit) {
      parts.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  parts.push(current);
  return parts;
};

const paramsOf = (text) => {
  const params = new Map();
  const pattern = /;\s*([^=;\s]+)\s*=\s*(?:"([^"]*)"|([^;\s]*))/g;
  for (const match of text.matchAll(pattern)) {
    const name = match[1].toLowerCase();
    if (!params.has(name)) params.set(name, match[2] ?? match[3]);
  }
  return params;
};

const iceServersOf = (header) => {
  if (!isText(header)) return [];
  const servers = [];
  for (const part of splitLinks(header)) {
    const match = /^\s*<([^>]*)>(.*)$/s.exec(part);
    if (!match || !match[1]) continue;
    const params = paramsOf(match[2]);
    const rels = (params.get('rel') ?? '').toLowerCase().split(/\s+/);
    if (!rels.includes('ice-server')) continue;
    const server = { urls: [match[1]] };
    const username = params.get('username');
    const credential = params.get('credential');
    if (username !== undefined) server.username = username;
    if (credential !== undefined) server.credential = credential;
    servers.push(server);
  }
  return servers;
};

const locationOf = (location, url) => {
  if (!isText(location) || location === '') return '';
  try {
    return new URL(location, url).href;
  } catch {
    return '';
  }
};

const isRetryStatus = (status) =>
  RETRY_STATUSES.includes(status) || (status >= 500 && status <= 599);

const verdictOf = (error) => {
  if (error?.isFinal) return { retry: false, reason: error.message };
  const status = error?.status ?? 0;
  if (!status) {
    const reason = error?.message || t('stream.connectionFailed');
    return { retry: true, reason };
  }
  const key = STATUS_TEXT[status];
  const known = key ? t(key) : error.statusText;
  const text = known || t('stream.status.rejected');
  const reason = t('stream.status.reason', { text, status: `${status}` });
  return { retry: isRetryStatus(status), reason };
};

const retryOf = (failures) => {
  if (failures >= MAX_ATTEMPTS) return { stop: true, delay: 0 };
  const index = Math.min(failures, RETRY_DELAYS.length) - 1;
  return { stop: false, delay: RETRY_DELAYS[Math.max(index, 0)] };
};

const retryText = (failures, delay) =>
  t('stream.retrying', {
    seconds: delay / 1000,
    attempt: failures,
    max: MAX_ATTEMPTS,
  });

const giveUpText = (name) => t('stream.giveUp', { name, count: MAX_ATTEMPTS });

const sampleOf = (entries, at) => {
  const sample = { at, bytes: 0, fps: null, reason: 'none', loss: 0, rtt: 0 };
  for (const entry of entries) {
    const kind = entry.kind ?? entry.mediaType;
    if (kind !== 'video') continue;
    if (entry.type === 'outbound-rtp') {
      sample.bytes = entry.bytesSent ?? 0;
      sample.fps = entry.framesPerSecond ?? null;
      sample.reason = entry.qualityLimitationReason ?? 'none';
    }
    if (entry.type === 'remote-inbound-rtp') {
      sample.loss = (entry.fractionLost ?? 0) * 100;
      sample.rtt = (entry.roundTripTime ?? 0) * 1000;
    }
  }
  return sample;
};

const healthOf = (before, after, age) => {
  const seconds = (after.at - before.at) / 1000;
  const bits = Math.max(0, after.bytes - before.bytes) * 8;
  const mbps = seconds > 0 ? bits / seconds / 1e6 : 0;
  const warnings = [];
  const { reason, loss, fps } = after;
  if (reason === 'bandwidth' || reason === 'cpu') {
    warnings.push(t(`stream.limited.${reason}`));
  }
  if (loss > LOSS_LIMIT) {
    warnings.push(t('stream.loss', { percent: Math.round(loss) }));
  }
  if (age > WARM_MS && fps !== null && fps < FPS_LIMIT) {
    warnings.push(t('stream.fps', { fps: Math.round(fps) }));
  }
  const live = [
    t('stream.live'),
    t('stream.mbps', { rate: formatDecimal(mbps, 1) }),
  ];
  const text = live.concat(warnings).join(' · ');
  return { mbps, warnings, text };
};

const gathered = (connection, signal) =>
  new Promise((resolve, reject) => {
    let timer = 0;
    let gathering = false;
    const finish = (error) => {
      clearTimeout(timer);
      connection.removeEventListener('icegatheringstatechange', advance);
      signal.removeEventListener('abort', cancel);
      if (error) reject(error);
      else resolve();
    };
    function cancel() {
      finish(signal.reason);
    }
    function advance() {
      const state = connection.iceGatheringState;
      if (state === 'complete') {
        finish();
        return;
      }
      if (state !== 'gathering' || gathering) return;
      gathering = true;
      clearTimeout(timer);
      timer = setTimeout(finish, GATHER_MS);
    }
    if (signal.aborted) {
      cancel();
      return;
    }
    timer = setTimeout(() => {
      finish(new WhipError(t('stream.error.ice')));
    }, GATHER_START_MS);
    signal.addEventListener('abort', cancel, { once: true });
    connection.addEventListener('icegatheringstatechange', advance);
    advance();
  });

const sameOrigin = (first, second) =>
  new URL(first).origin === new URL(second).origin;

const headersOf = (token, extra = {}) => {
  const headers = { ...extra };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
};

const timeoutOf = (ms) => globalThis.AbortSignal?.timeout?.(ms);

const preferCodecs = (transceiver, kind) => {
  const capabilities = globalThis.RTCRtpReceiver?.getCapabilities?.(kind);
  if (!capabilities || typeof transceiver.setCodecPreferences !== 'function') {
    return;
  }
  try {
    transceiver.setCodecPreferences(orderCodecs(capabilities.codecs, kind));
  } catch {
    return undefined;
  }
};

const directErrorOf = (error) => {
  const isTimeout = error?.name === 'TimeoutError';
  const text = isTimeout
    ? t('stream.error.noAnswer')
    : t('stream.error.unreachable');
  return new WhipError(text);
};

const relayErrorOf = (error) => {
  const text = t(RELAY_ERRORS[error?.code] ?? 'stream.error.relay');
  return new WhipError(text, 0, '', RELAY_FINAL.includes(error?.code));
};

const within = (promise, ms) => {
  let timer = 0;
  const limit = new Promise((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
};

const limitSender = async (sender, bitrate) => {
  const params = sender.getParameters();
  if (!params.encodings?.length) params.encodings = [{}];
  params.encodings[0].maxBitrate = bitrate;
  params.encodings[0].maxFramerate = MAX_FRAMERATE;
  try {
    await sender.setParameters(params);
  } catch {
    return undefined;
  }
};

class WhipStream {
  #destination = null;
  #tracks = null;
  #ice = null;
  #onChange = null;
  #onNotice = null;
  #relay = null;
  #connection = null;
  #location = '';
  #sessionToken = '';
  #links = [];
  #failures = 0;
  #run = 0;
  #retryTimer = 0;
  #connectTimer = 0;
  #lostTimer = 0;
  #healthTimer = 0;
  #gathering = null;
  #sample = null;
  #connectedAt = 0;
  #isRelayed = false;
  #isStopped = false;

  constructor({ destination, tracks, ice, ...hooks }) {
    this.#destination = destination;
    this.#tracks = tracks;
    this.#ice = ice;
    this.#onChange = hooks.onChange;
    this.#onNotice = hooks.onNotice;
    this.#relay = hooks.relay ?? null;
    this.id = destination.id;
    this.name = destination.name;
    this.state = 'idle';
    this.text = '';
  }

  get isActive() {
    return ['connecting', 'live', 'retrying'].includes(this.state);
  }

  start() {
    return this.#attempt();
  }

  async stop() {
    if (this.#isStopped) return;
    this.#isStopped = true;
    this.#run++;
    clearTimeout(this.#retryTimer);
    const gone = this.#drop();
    this.#set('stopped', '');
    await gone;
  }

  replaceSound(track) {
    const isOther = ({ kind }) => kind !== track.kind;
    this.#tracks = [...this.#tracks.filter(isOther), track];
    const connection = this.#connection;
    const run = this.#run;
    const fail = () => {
      if (!this.#isCurrent(run) || connection !== this.#connection) return;
      this.#fail(run, new WhipError(t('stream.error.failed')));
    };
    for (const sender of connection?.getSenders() ?? []) {
      if (sender.track?.kind !== track.kind) continue;
      sender.replaceTrack(track).catch(fail);
    }
  }

  abandon() {
    if (this.#isStopped) return;
    this.#isStopped = true;
    this.#run++;
    if (this.#location && !this.#isRelayed) {
      const headers = headersOf(this.#sessionToken);
      const options = { method: 'DELETE', headers, keepalive: true };
      fetch(this.#location, options).catch(() => undefined);
    }
    this.#clear();
    this.#connection?.close();
    this.#connection = null;
    this.#location = '';
  }

  #set(state, text) {
    this.state = state;
    this.text = text;
    this.#onChange?.(this);
  }

  #isCurrent(run) {
    return run === this.#run && !this.#isStopped;
  }

  #clear() {
    this.#gathering?.abort();
    this.#gathering = null;
    clearTimeout(this.#connectTimer);
    clearTimeout(this.#lostTimer);
    clearInterval(this.#healthTimer);
    this.#lostTimer = 0;
    this.#connectTimer = 0;
    this.#healthTimer = 0;
    this.#sample = null;
  }

  #drop() {
    this.#clear();
    this.#connection?.close();
    this.#connection = null;
    const location = this.#location;
    const token = this.#sessionToken;
    this.#location = '';
    if (!location) return Promise.resolve();
    if (this.#isRelayed) {
      const request = this.#relay({ action: 'delete', location, token });
      return within(request, DELETE_MS)
        .then(() => undefined)
        .catch(() => undefined);
    }
    const headers = headersOf(token);
    const signal = timeoutOf(DELETE_MS);
    return fetch(location, { method: 'DELETE', headers, signal })
      .then(() => undefined)
      .catch(() => undefined);
  }

  async #attempt() {
    const run = ++this.#run;
    this.#set('connecting', t('stream.connecting'));
    try {
      const configuration = await this.#ice();
      if (!this.#isCurrent(run)) return;
      const Connection = globalThis.RTCPeerConnection;
      const iceServers = configuration.iceServers.concat(this.#links);
      const connection = new Connection({ ...configuration, iceServers });
      this.#connection = connection;
      connection.addEventListener('connectionstatechange', () => {
        this.#onState(run, connection);
      });
      const senders = this.#addTracks(connection);
      await connection.setLocalDescription(await connection.createOffer());
      if (!this.#isCurrent(run)) return;
      const gathering = new AbortController();
      this.#gathering = gathering;
      await gathered(connection, gathering.signal);
      if (!this.#isCurrent(run)) return;
      this.#gathering = null;
      const sdp = await this.#post(connection.localDescription.sdp);
      if (!this.#isCurrent(run)) return void this.#drop();
      await connection.setRemoteDescription({ type: 'answer', sdp });
      if (!this.#isCurrent(run)) return;
      if (connection.connectionState !== 'connected') {
        this.#connectTimer = setTimeout(() => {
          if (this.#isCurrent(run)) {
            this.#fail(run, new WhipError(t('stream.error.timeout')));
          }
        }, CONNECT_MS);
      }
      const { bitrate } = this.#destination;
      if (senders.video) await limitSender(senders.video, bitrate);
      if (connection.connectionState === 'connected') this.#onState(run);
    } catch (error) {
      if (this.#isCurrent(run)) await this.#fail(run, error);
    }
  }

  #addTracks(connection) {
    const senders = {};
    for (const track of this.#tracks) {
      const direction = 'sendonly';
      const transceiver = connection.addTransceiver(track, { direction });
      preferCodecs(transceiver, track.kind);
      senders[track.kind] = transceiver.sender;
    }
    return senders;
  }

  async #post(offer) {
    const reply = this.#isRelayed
      ? await this.#relayOffer(offer)
      : await this.#directOffer(offer);
    if (reply.status !== 201) {
      const { status, statusText } = reply;
      throw new WhipError(
        t('stream.error.http', { status: `${status}` }),
        status,
        statusText,
      );
    }
    const { url, token } = this.#destination;
    this.#location = locationOf(reply.location, reply.url);
    this.#sessionToken = sameOrigin(reply.url, url) ? token : '';
    this.#links = iceServersOf(reply.links);
    if (!reply.sdp.trim()) throw new WhipError(t('stream.error.empty'));
    return reply.sdp;
  }

  async #directOffer(offer) {
    const { url, token } = this.#destination;
    const type = { 'Content-Type': 'application/sdp' };
    const headers = headersOf(token, type);
    const signal = timeoutOf(POST_MS);
    let response;
    try {
      const body = offer;
      response = await fetch(url, { method: 'POST', headers, body, signal });
    } catch (error) {
      if (!this.#relay) throw directErrorOf(error);
      this.#isRelayed = true;
      return this.#relayOffer(offer);
    }
    const { status, statusText } = response;
    const answered = response.url || url;
    const location = response.headers.get('Location');
    const links = response.headers.get('Link');
    const sdp = status === 201 ? await response.text() : '';
    return { status, statusText, url: answered, location, links, sdp };
  }

  async #relayOffer(offer) {
    const { url, token } = this.#destination;
    let reply;
    try {
      reply = await this.#relay({ action: 'offer', url, token, sdp: offer });
    } catch (error) {
      throw relayErrorOf(error);
    }
    const { status, location } = reply;
    const links = (reply.links ?? []).join(', ');
    const sdp = reply.sdp ?? '';
    return { status, statusText: '', url, location, links, sdp };
  }

  #onState(run, connection = this.#connection) {
    if (!this.#isCurrent(run) || connection !== this.#connection) return;
    const state = connection.connectionState;
    if (state === 'connected') return void this.#connected(run);
    clearTimeout(this.#lostTimer);
    this.#lostTimer = 0;
    if (state === 'failed') {
      this.#fail(run, new WhipError(t('stream.error.failed')));
    } else if (state === 'disconnected') {
      this.#lostTimer = setTimeout(() => {
        const error = new WhipError(t('stream.error.lost'));
        if (this.#isCurrent(run)) this.#fail(run, error);
      }, LOST_MS);
    }
  }

  #connected(run) {
    clearTimeout(this.#connectTimer);
    this.#connectTimer = 0;
    clearTimeout(this.#lostTimer);
    this.#lostTimer = 0;
    if (this.#healthTimer) return;
    this.#failures = 0;
    this.#connectedAt = performance.now();
    this.#set('live', t('stream.live'));
    this.#poll(run);
    this.#healthTimer = setInterval(() => this.#poll(run), HEALTH_MS);
  }

  async #poll(run) {
    const connection = this.#connection;
    if (!connection) return;
    let report;
    try {
      report = await connection.getStats();
    } catch {
      return;
    }
    if (!this.#isCurrent(run) || connection !== this.#connection) return;
    const sample = sampleOf([...report.values()], performance.now());
    const before = this.#sample;
    this.#sample = sample;
    if (!before) return;
    const health = healthOf(before, sample, sample.at - this.#connectedAt);
    this.#set('live', health.text);
  }

  async #fail(run, error) {
    this.#run++;
    const verdict = verdictOf(error);
    const gone = this.#drop();
    if (!verdict.retry) {
      this.#set('failed', t('stream.failed', { reason: verdict.reason }));
      await gone;
      return;
    }
    const failures = ++this.#failures;
    const step = retryOf(failures);
    if (step.stop) {
      this.#set('failed', t('stream.failed', { reason: verdict.reason }));
      this.#onNotice?.(giveUpText(this.name));
      await gone;
      return;
    }
    const next = this.#run;
    this.#set('retrying', retryText(failures, step.delay));
    this.#retryTimer = setTimeout(() => {
      if (next === this.#run && !this.#isStopped) this.#attempt();
    }, step.delay);
    await gone;
  }
}

export { STORAGE_KEY, DESTINATIONS_EVENT, NAME_LENGTH };
export { limitText };
export { MIN_BITRATE, MAX_BITRATE };
export { WhipError, WhipStream };
export { isEndpointUrl, problemOf, destinationOf, destinationsOf };
export { emptyDestination, canEnable, putDestination };
export { readDestinations, writeDestinations };
export { sameDestinations, saveDestinations };
export { orderCodecs, iceServersOf, locationOf };
export { isRetryStatus, verdictOf, retryOf, retryText, giveUpText };
export { sampleOf, healthOf };
