import './video-share-dialog.js';
import {
  describeVideo,
  newRoom,
  readShare,
  shareUrlOf,
} from './video-pieces.js';
import { VideoSwarm } from './video-swarm.js';

const KEY_PREFIX = 'xxii:video-share:';

const savedRoom = (key, id) => {
  let previous;
  try {
    previous = readShare(localStorage.getItem(KEY_PREFIX + key) ?? '');
  } catch {
    return newRoom();
  }
  if (previous?.id === id) return previous.room;
  const room = newRoom();
  try {
    localStorage.setItem(KEY_PREFIX + key, `#${room}.${id}`);
  } catch {
    return room;
  }
  return room;
};

class VideoShares {
  constructor(layers) {
    this.layers = layers;
    this.seeds = new Map();
    this.published = new Map();
    this.dialog = null;
    window.addEventListener('pagehide', () => {
      for (const seed of this.seeds.values()) seed.close();
      this.seeds.clear();
      for (const { seed } of this.published.values()) seed.close();
      this.published.clear();
    });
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

  stopPublished(url) {
    const token = new URL(url).hash.slice(1);
    this.published.get(token)?.seed.close();
    this.published.delete(token);
  }

  async publish({ key, name, mime, source, details, url }) {
    const signal = new AbortController().signal;
    const file = await source(signal);
    const { id, manifest } = await describeVideo(
      file,
      name,
      mime,
      () => {},
      signal,
      details,
    );
    const expected = url ? readShare(new URL(url).hash) : null;
    if (expected && expected.id !== id) {
      throw new Error(
        'The source changed. Publish it again to create a new link.',
      );
    }
    const room = expected?.room ?? savedRoom(`published:${key}/${id}`, id);
    const token = `${room}.${id}`;
    const active = this.published.get(token);
    if (active) {
      await active.ready;
      return shareUrlOf(room, id);
    }
    const seed = new VideoSwarm({ id, room, manifest, source: file });
    const ready = seed.start();
    const session = { seed, ready };
    this.published.set(token, session);
    try {
      await ready;
      return shareUrlOf(room, id);
    } catch (error) {
      if (this.published.get(token) === session) this.published.delete(token);
      seed.close();
      throw error;
    }
  }

  async open({ key, name, mime, source, details: metadata }) {
    if (this.dialog) return;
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
    view.addEventListener('xxii-video-share-stop', () => {
      if (!shown) return;
      shown.close();
      this.seeds.delete(key);
      view.close();
    });
    document.body.append(view);
    this.layers?.push('video-share');
    view.open();
    const show = (active) => {
      shown = active;
      view.showLink(shareUrlOf(active.room, active.pieces.id));
      view.status = 'Sharing while this tab stays open.';
    };
    const active = this.seeds.get(key);
    if (active) return void show(active);
    try {
      const file = await source(signal);
      const { id, manifest } = await describeVideo(
        file,
        name,
        mime,
        (value) => {
          view.progress = value;
        },
        signal,
        metadata,
      );
      const room = savedRoom(key, id);
      seed = new VideoSwarm({ id, room, manifest, source: file });
      const stopPending = () => seed.close();
      signal.addEventListener('abort', stopPending, { once: true });
      await seed.start();
      signal.throwIfAborted();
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
