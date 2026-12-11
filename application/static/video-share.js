import './video-share-dialog.js';
import {
  describeVideo,
  newRoom,
  readShare,
  shareUrlOf,
} from './video-pieces.js';
import { VideoSwarm } from './video-swarm.js';
import { MAX_POSTER } from './video-metadata.js';
import { sha256Hex } from './hash.js';
import { PREFERENCES_RESET, captureLocalPreferences } from './preferences.js';

const KEY_PREFIX = 'xxii:video-share:';

const savedRoom = (storage, key, id) => {
  let previous;
  try {
    previous = readShare(storage.getItem(KEY_PREFIX + key) ?? '');
  } catch {
    return newRoom();
  }
  if (previous?.id === id) return previous.room;
  const room = newRoom();
  try {
    storage.setItem(KEY_PREFIX + key, `#${room}.${id}`);
  } catch {
    return room;
  }
  return room;
};

const describeShare = async (options, progress, signal) => {
  const { source, poster, name, mime, details } = options;
  const file = await source(signal);
  const image = await poster?.(signal);
  let descriptor = details?.poster;
  if (!descriptor && image?.size >= 3 && image.size <= MAX_POSTER) {
    descriptor = {
      size: image.size,
      checksum: await sha256Hex(await image.arrayBuffer()),
    };
  }
  const metadata = descriptor ? { ...details, poster: descriptor } : details;
  const video = await describeVideo(
    file,
    name,
    mime,
    progress,
    signal,
    metadata,
  );
  return { ...video, source: file, poster: image };
};

class VideoShares {
  constructor(layers) {
    this.layers = layers;
    this.seeds = new Map();
    this.published = new Map();
    this.catalog = new Map();
    this.onChange = null;
    this.dialog = null;
    const stop = () => {
      this.dialog?.close();
      for (const seed of this.seeds.values()) seed.close();
      this.seeds.clear();
      for (const { seed } of this.published.values()) seed.close();
      this.published.clear();
      this.catalog.clear();
      this.onChange?.();
    };
    window.addEventListener('pagehide', stop);
    window.addEventListener(PREFERENCES_RESET, stop);
  }

  get active() {
    return (
      this.seeds.size > 0 || this.published.size > 0 || Boolean(this.dialog)
    );
  }

  closeDialog() {
    this.dialog?.close();
  }

  isPublished(url) {
    const token = new URL(url).hash.slice(1);
    return this.published.has(token);
  }

  list() {
    return [...this.catalog.values()].map(({ key, name, url }) => ({
      key,
      name,
      url,
    }));
  }

  isSeeding(key) {
    return this.seeds.has(key);
  }

  stop(key) {
    this.catalog.get(key)?.stop();
  }

  stopPublished(url) {
    const token = new URL(url).hash.slice(1);
    this.published.get(token)?.seed.close();
    this.published.delete(token);
    this.#forget(token);
  }

  #remember(key, item) {
    this.catalog.set(key, item);
    this.onChange?.();
  }

  #forget(key) {
    if (!this.catalog.delete(key)) return;
    this.onChange?.();
  }

  #rememberPublished(token, name, url) {
    this.#remember(token, {
      key: token,
      name: name || 'Video',
      url,
      stop: () => this.stopPublished(url),
    });
  }

  async publish(options) {
    const { key, url } = options;
    const { storage, active: isCurrent } = captureLocalPreferences();
    const signal = new AbortController().signal;
    const video = await describeShare(options, () => {}, signal);
    const { id, manifest } = video;
    if (!isCurrent()) throw new Error('The sharing account changed.');
    const expected = url ? readShare(new URL(url).hash) : null;
    if (expected && expected.id !== id) {
      throw new Error(
        'The source changed. Publish it again to create a new link.',
      );
    }
    const room =
      expected?.room ?? savedRoom(storage, `published:${key}/${id}`, id);
    const token = `${room}.${id}`;
    const result = { url: shareUrlOf(room, id), details: manifest.details };
    const active = this.published.get(token);
    if (active) {
      await active.ready;
      if (!isCurrent()) throw new Error('The sharing account changed.');
      this.#rememberPublished(token, options.name, result.url);
      return result;
    }
    const seed = new VideoSwarm({ room, ...video });
    const ready = seed.start();
    const session = { seed, ready };
    this.published.set(token, session);
    this.onChange?.();
    try {
      await ready;
      if (!isCurrent()) throw new Error('The sharing account changed.');
      this.#rememberPublished(token, options.name, result.url);
      return result;
    } catch (error) {
      if (this.published.get(token) === session) {
        this.published.delete(token);
        this.onChange?.();
      }
      seed.close();
      throw error;
    }
  }

  async open(options) {
    const { key } = options;
    if (this.dialog) return;
    const { storage, active: isCurrent } = captureLocalPreferences();
    const view = document.createElement('xxii-video-share');
    const control = new AbortController();
    const { signal } = control;
    let seed = null;
    let shown = null;
    this.dialog = view;
    view.addEventListener('xxii-video-share-close', () => {
      control.abort();
      view.remove();
      if (this.dialog === view) this.dialog = null;
      this.layers?.pop('video-share');
    });
    const drop = () => {
      shown?.close();
      this.seeds.delete(key);
      this.#forget(key);
    };
    view.addEventListener('xxii-video-share-stop', () => {
      if (!shown) return;
      drop();
      view.close();
    });
    document.body.append(view);
    this.layers?.push('video-share');
    view.open();
    const show = (activeSeed) => {
      shown = activeSeed;
      const url = shareUrlOf(activeSeed.room, activeSeed.pieces.id);
      this.#remember(key, {
        key,
        name: options.name || 'Video',
        url,
        stop: drop,
      });
      view.showLink(url);
      view.status = 'Sharing while this tab stays open.';
    };
    const active = this.seeds.get(key);
    if (active) return void show(active);
    try {
      const video = await describeShare(
        options,
        (value) => {
          view.progress = value;
        },
        signal,
      );
      if (!isCurrent()) throw new Error('The sharing account changed.');
      const room = savedRoom(storage, key, video.id);
      seed = new VideoSwarm({ room, ...video });
      const stopPending = () => seed.close();
      signal.addEventListener('abort', stopPending, { once: true });
      await seed.start();
      signal.throwIfAborted();
      if (!isCurrent()) throw new Error('The sharing account changed.');
      signal.removeEventListener('abort', stopPending);
      this.seeds.set(key, seed);
      show(seed);
    } catch (error) {
      seed?.close();
      if (signal.aborted) return;
      view.hideProgress();
      view.status = error.message;
    }
  }
}

export { VideoShares };
