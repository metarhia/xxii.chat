import { createHash } from './globalstorage.js';
import { detailsOf } from './video-metadata.js';
import { hexOf, sha256Hex } from './hash.js';
import { Metacom } from './metacom.js';
import { protectionBoard } from './protection-board.js';
import { sendBlob } from './files.js';

const VERSION = 3;
const PIECE_BYTES = 512 * 1024;
const MAX_VIDEO_GIB = 6;
const MAX_VIDEO_BYTES = MAX_VIDEO_GIB * 1024 ** 3;
const MAX_PIECES = MAX_VIDEO_BYTES / PIECE_BYTES;
const POSTER_INDEX = 0xffffffff;
const HASH_BATCH = 8;
const HASH = /^[0-9a-f]{64}$/;
const VIDEO_TYPES = ['video/mp4', 'video/webm', 'video/quicktime', 'video/ogg'];
const MEMORY_PIECES = 16;
const CALL_TIMEOUT = 120_000;
const encoder = new TextEncoder();

const isHash = (value) => typeof value === 'string' && HASH.test(value);

const newRoom = () => hexOf(crypto.getRandomValues(new Uint8Array(32)));

const shareUrlOf = (room, id, options = {}) => {
  const url = new URL('/watch.html', location.origin);
  const { time, chat, message } = options;
  if (Number.isFinite(time) && time >= 0) {
    url.searchParams.set('t', String(time));
  }
  if (chat && message) {
    url.searchParams.set('chat', chat);
    url.searchParams.set('message', message);
  }
  url.hash = `${room}.${id}`;
  return url.href;
};

const readShare = (fragment) => {
  const [room, id, extra] = fragment.slice(1).split('.');
  return isHash(room) && isHash(id) && extra === undefined
    ? { room, id }
    : null;
};

const videoUrlOf = (video, options) => {
  const share = readShare(`#${video}`);
  return share ? shareUrlOf(share.room, share.id, options) : '';
};

const validIndex = (manifest, index) =>
  Number.isInteger(index) && index >= 0 && index < manifest?.hashes?.length;

const pieceSize = (manifest, index) =>
  Math.min(PIECE_BYTES, manifest.size - index * PIECE_BYTES);

const hasPart = (manifest, index) =>
  index === POSTER_INDEX
    ? Boolean(manifest?.details?.poster)
    : validIndex(manifest, index);

const pieceReference = (manifest, index) => {
  if (!hasPart(manifest, index)) return null;
  if (index === POSTER_INDEX) {
    const { checksum, size } = manifest.details.poster;
    return { hash: 'sha256', digest: checksum, size };
  }
  const digest = manifest.hashes[index];
  return { hash: 'sha256', digest, size: pieceSize(manifest, index) };
};

const pieceDestination = (namespace, spec) => (remote) => {
  if (
    remote?.hash !== spec.hash ||
    remote.digest !== spec.digest ||
    remote.size !== spec.size
  ) {
    throw new Error('Remote piece does not match the video manifest.');
  }
  return { namespace, ...spec };
};

const verifiedPoster = async (poster, data) => {
  if (!poster || data?.byteLength !== poster.size) return false;
  const bytes = new Uint8Array(data);
  if (bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255) return false;
  const checksum = await sha256Hex(bytes);
  return checksum === poster.checksum;
};

const sealManifest = (manifest) => {
  const { version, name, mime, size, pieceBytes, hashes, digest, details } =
    manifest;
  const fields = [version, name, mime, size, pieceBytes, hashes, digest];
  if (details) fields.push(details);
  return sha256Hex(encoder.encode(JSON.stringify(fields)));
};

const checkedManifest = async (id, value) => {
  if (!value || !isHash(id)) return null;
  const { version, name, mime, size, pieceBytes, hashes, digest } = value;
  const valid =
    version === VERSION &&
    pieceBytes === PIECE_BYTES &&
    isHash(digest) &&
    typeof name === 'string' &&
    name.length > 0 &&
    name.length <= 160 &&
    VIDEO_TYPES.includes(mime) &&
    Number.isSafeInteger(size) &&
    size > 0 &&
    size <= MAX_VIDEO_BYTES &&
    Array.isArray(hashes) &&
    hashes.length === Math.ceil(size / PIECE_BYTES) &&
    hashes.every(isHash);
  if (!valid) return null;
  const manifest = { version, name, mime, size, pieceBytes, hashes, digest };
  if (value.details !== undefined) {
    const details = detailsOf(value.details);
    if (!details) return null;
    manifest.details = details;
  }
  const seal = await sealManifest(manifest);
  return seal === id ? manifest : null;
};

const describeVideo = async (
  file,
  title,
  mime,
  progress,
  signal,
  details = null,
) => {
  const { size } = file;
  if (!size || size > MAX_VIDEO_BYTES) {
    throw new Error(`Share a video between 1 byte and ${MAX_VIDEO_GIB} GiB.`);
  }
  if (!VIDEO_TYPES.includes(mime)) {
    throw new Error('Share an MP4, WebM, MOV, or Ogg video.');
  }
  const name = title.trim().slice(0, 160) || 'Shared video';
  const hashes = [];
  const hash = createHash('sha256');
  const batchBytes = HASH_BATCH * PIECE_BYTES;
  for (let offset = 0; offset < size; offset += batchBytes) {
    signal.throwIfAborted();
    const end = Math.min(size, offset + batchBytes);
    const data = new Uint8Array(await file.slice(offset, end).arrayBuffer());
    const batch = [];
    for (let at = 0; at < data.length; at += PIECE_BYTES) {
      batch.push(sha256Hex(data.subarray(at, at + PIECE_BYTES)));
    }
    hash.update(data);
    const digests = await Promise.all(batch);
    hashes.push(...digests);
    progress(end / size);
  }
  signal.throwIfAborted();
  const digest = hash.digest('hex');
  const manifest = {
    version: VERSION,
    name,
    mime,
    size,
    pieceBytes: PIECE_BYTES,
    hashes,
    digest,
  };
  if (details) {
    const checked = detailsOf(details);
    if (!checked) throw new Error('Invalid video details.');
    manifest.details = checked;
  }
  const id = await sealManifest(manifest);
  return { id, manifest };
};

const videoClient = async () => {
  const service = navigator.serviceWorker;
  if (!service) throw new Error('Video storage is unavailable.');
  const { active } = await service.ready;
  const url = location.origin.replace(/^http/, 'ws');
  const worker = service.controller ?? active;
  const client = Metacom.create(url, { worker, callTimeout: CALL_TIMEOUT });
  const options = { kind: 'ordinary', proxied: true };
  protectionBoard.watch('pieces', client, options);
  await client.open();
  if (!client.api.videostore?.restore) await client.load('videostore');
  if (!client.api.videostore?.restore) {
    throw new Error('Video storage is unavailable.');
  }
  return client;
};

const cachedVideoDetails = async (id, room) => {
  if (!isHash(id) || !isHash(room)) return null;
  const client = await videoClient();
  return client.api.videostore.details({ id, room });
};

class VideoPieces {
  constructor(id, source = null, { room } = {}) {
    this.id = id;
    this.room = room;
    this.source = source;
    this.manifest = null;
    this.pieces = new Set();
    this.persisted = new Set();
    this.memory = new Map();
    this.poster = false;
  }

  get key() {
    return { id: this.id, room: this.room };
  }

  #loadIndices(view) {
    const { complete, indices, poster } = view ?? {};
    if (!this.manifest || !Array.isArray(indices)) return;
    this.poster = poster === true;
    this.pieces.clear();
    this.persisted.clear();
    const total = this.manifest.hashes.length;
    const values = complete === true ? this.manifest.hashes.keys() : indices;
    for (const index of values) {
      if (index >= total || !validIndex(this.manifest, index)) continue;
      this.pieces.add(index);
      this.persisted.add(index);
    }
    for (const index of this.memory.keys()) this.pieces.add(index);
  }

  async restore() {
    const client = await videoClient();
    const view = await client.api.videostore.restore(this.key);
    this.manifest = await checkedManifest(this.id, view?.manifest);
    if (this.manifest) this.#loadIndices(view);
    return this.manifest;
  }

  async install(manifest) {
    const valid = await checkedManifest(this.id, manifest);
    if (!valid) throw new Error('Invalid shared video manifest.');
    this.manifest = valid;
    await this.#installLocal().catch(() => {});
  }

  async #installLocal() {
    const client = await videoClient();
    const view = await client.api.videostore.install({
      ...this.key,
      manifest: this.manifest,
    });
    this.#loadIndices(view);
    return client;
  }

  has(index) {
    if (index === POSTER_INDEX) return this.poster;
    return Boolean(this.source) || this.pieces.has(index);
  }

  async get(index) {
    if (!this.has(index) || !hasPart(this.manifest, index)) return null;
    if (index === POSTER_INDEX) {
      const bytes = await this.#cached(index);
      if (await verifiedPoster(this.manifest.details.poster, bytes)) {
        return bytes;
      }
      this.poster = false;
      return null;
    }
    const { manifest, source } = this;
    const offset = index * PIECE_BYTES;
    const verified = this.memory.get(index);
    let bytes = verified;
    if (!bytes) {
      if (source) {
        bytes = await source.slice(offset, offset + PIECE_BYTES).arrayBuffer();
      } else {
        bytes = await this.#cached(index);
      }
    }
    if (bytes?.byteLength === pieceSize(manifest, index)) {
      if (bytes === verified) return bytes;
      const hash = await sha256Hex(bytes);
      if (hash === manifest.hashes[index]) return bytes;
    }
    this.pieces.delete(index);
    this.persisted.delete(index);
    this.memory.delete(index);
    return null;
  }

  async offer(index, client) {
    if (!this.has(index) || !hasPart(this.manifest, index)) return null;
    const input = { ...this.key, index };
    if (index !== POSTER_INDEX && (this.source || this.memory.has(index))) {
      const bytes = await this.get(index);
      if (!bytes) return null;
      return sendBlob(client, new Blob([bytes]), (stream) =>
        client.api.videostore.openTransfer({ ...input, stream }),
      );
    }
    return client.api.videostore.openTransfer(input);
  }

  async receive(index, device, client) {
    const ok = await client.api.videostore.receiveTransfer({
      ...this.key,
      index,
      device,
    });
    if (!ok) return null;
    if (index === POSTER_INDEX) {
      this.poster = true;
    } else {
      this.persisted.add(index);
      this.pieces.add(index);
    }
    return this.get(index);
  }

  async #cached(index) {
    try {
      return await this.#readLocal(index, await videoClient());
    } catch {
      try {
        return await this.#readLocal(index, await this.#installLocal());
      } catch {
        return null;
      }
    }
  }

  async #readLocal(index, client) {
    const readable = client.createReadable();
    try {
      const result = await client.api.videostore.get({
        ...this.key,
        index,
        stream: readable.id,
      });
      if (!result) return null;
      return (await readable.toBlob()).arrayBuffer();
    } finally {
      if (readable.streaming) await readable.terminate().catch(() => {});
    }
  }

  async #persist(index, bytes) {
    const write = async (client) =>
      sendBlob(client, new Blob([bytes]), (stream) =>
        client.api.videostore.put({ ...this.key, index, stream }),
      );
    const persist = async () => {
      try {
        return await write(await videoClient());
      } catch {
        return write(await this.#installLocal());
      }
    };
    return persist().catch(() => false);
  }

  async put(index, bytes) {
    if (!hasPart(this.manifest, index)) return false;
    if (index === POSTER_INDEX) {
      const verified = await verifiedPoster(
        this.manifest.details.poster,
        bytes,
      );
      if (!verified) return false;
      this.poster = await this.#persist(index, bytes);
      return true;
    }
    if (bytes.byteLength !== pieceSize(this.manifest, index)) return false;
    const hash = await sha256Hex(bytes);
    if (hash !== this.manifest.hashes[index]) return false;
    const persisted = await this.#persist(index, bytes);
    this.pieces.add(index);
    if (persisted) {
      this.persisted.add(index);
      this.memory.delete(index);
      return true;
    }
    if (this.memory.size >= MEMORY_PIECES) {
      const first = this.memory.keys().next().value;
      this.memory.delete(first);
      this.pieces.delete(first);
    }
    this.memory.set(index, bytes);
    return true;
  }
}

export { PIECE_BYTES, MAX_PIECES, POSTER_INDEX };
export { checkedManifest, validIndex, hasPart, pieceSize, verifiedPoster };
export { isHash, newRoom, shareUrlOf, readShare, describeVideo, VideoPieces };
export {
  videoUrlOf,
  cachedVideoDetails,
  pieceReference,
  pieceDestination,
  videoClient,
};
