import { initialsOf } from './avatar.js';
import { createButton } from './record-panel.js';

const TAG = 'xxii-call-tile';

const createVideo = () => {
  const video = document.createElement('video');
  video.autoplay = true;
  video.muted = true;
  video.playsInline = true;
  return video;
};

const createAvatar = () => {
  const wrap = document.createElement('div');
  wrap.className = 'avatar-wrap';
  const avatar = document.createElement('div');
  avatar.className = 'avatar';
  wrap.append(avatar);
  return wrap;
};

const streamOf = (track) => {
  const Stream = globalThis.MediaStream;
  if (!Stream || !track) return null;
  return new Stream([track]);
};

const showTrack = (video, track) => {
  const current = video.srcObject?.getVideoTracks?.()[0] ?? null;
  if (current === track) return;
  video.srcObject = streamOf(track);
  if (track) video.play().catch(() => undefined);
};

const paintPerson = (root, track, name, color) => {
  const video = root.querySelector('video');
  const wrap = root.querySelector('.avatar-wrap');
  const avatar = wrap?.querySelector('.avatar');
  const live = Boolean(track);
  if (video) {
    video.classList.toggle('hidden', !live);
    showTrack(video, track);
  }
  wrap?.classList.toggle('hidden', live);
  if (!avatar || live) return;
  avatar.style.background = color;
  avatar.textContent = initialsOf(name);
};

const createHandBadge = (isLocal) => {
  if (!isLocal) {
    const badge = document.createElement('span');
    badge.className = 'call-hand-badge hidden';
    return badge;
  }
  const badge = createButton('hand', '');
  badge.className = 'call-hand-badge hidden';
  badge.title = 'Lower hand';
  badge.setAttribute('aria-label', 'Lower hand');
  return badge;
};

const registerTile = () => {
  const registry = globalThis.customElements;
  if (registry.get(TAG)) return;

  class CallTile extends globalThis.HTMLElement {
    #video = null;
    #name = null;
    #poor = null;
    #hand = null;

    initialize(endpoint, local, slot) {
      const screen = slot === 'screen';
      const document = this.ownerDocument;
      this.className = screen ? 'call-tile screen-tile' : 'call-tile';
      this.dataset.endpoint = endpoint;
      this.dataset.slot = slot;
      this.setAttribute('role', 'article');
      this.#video = createVideo();
      this.#name = document.createElement('span');
      this.#name.className = 'call-name';
      const menu = createButton('tile-menu', '⋯');
      menu.setAttribute('aria-label', 'Participant options');
      menu.setAttribute('aria-haspopup', 'true');
      menu.setAttribute('aria-expanded', 'false');
      const bars = document.createElement('span');
      bars.className = 'connection-bars';
      bars.setAttribute('role', 'img');
      const stats = document.createElement('pre');
      stats.className = 'tile-stats hidden';
      this.#poor = createButton(
        'audio-only',
        'Poor connection · try audio only',
      );
      this.#poor.classList.add('call-poor', 'hidden');
      this.#hand = createHandBadge(local);
      this.append(this.#video);
      if (!screen) this.append(createAvatar());
      this.append(this.#name, bars, menu, stats, this.#poor, this.#hand);
    }

    paintCamera({ track, name, color, line, local, poor, order }) {
      this.classList.toggle('local', local);
      paintPerson(this, track, name, color);
      this.#name.textContent = line;
      this.#poor.classList.toggle('hidden', !poor);
      this.#hand.classList.toggle('hidden', !order);
      this.#hand.textContent = order ? `✋ ${order}` : '';
      if (order && !local) {
        this.#hand.setAttribute('aria-label', `hand raised, number ${order}`);
      }
    }

    paintScreen(track, text) {
      showTrack(this.#video, track);
      this.#name.textContent = text;
    }

    clearVideo() {
      showTrack(this.#video, null);
    }
  }
  registry.define(TAG, CallTile);
};

const createTile = (endpoint, local, slot = 'camera') => {
  registerTile();
  const tile = document.createElement(TAG);
  tile.initialize(endpoint, local, slot);
  return tile;
};

export { createAvatar, createTile, createVideo, paintPerson, streamOf };
