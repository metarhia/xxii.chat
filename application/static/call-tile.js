import { initialsOf } from './avatar.js';
import { videoAspect } from './layout.js';
import { t } from './locale.js';
import { createButton } from './record-panel.js';
import { REACTION_SHOW_MS } from './call-hands.js';

const TAG = 'xxii-call-tile';

const createVideo = (doc = document) => {
  const video = doc.createElement('video');
  video.autoplay = true;
  video.muted = true;
  video.playsInline = true;
  return video;
};

const createAvatar = (doc = document) => {
  const wrap = doc.createElement('div');
  wrap.className = 'avatar-wrap';
  const avatar = doc.createElement('div');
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
  if (!video) return;
  const current = video.srcObject?.getVideoTracks?.()[0] ?? null;
  if (current === track) return;
  video.srcObject = streamOf(track);
  if (track) video.play().catch(() => undefined);
};

const paintSpeaking = (element, speaking, level) => {
  element.classList.toggle('speaking', speaking === true);
  const ring = `${Math.round((level ?? 0) * 20)}px`;
  const current = element.style.getPropertyValue('--speaking-ring');
  if (current !== ring) element.style.setProperty('--speaking-ring', ring);
};

const floatReaction = (element, timers, text) => {
  const float = element.ownerDocument.createElement('span');
  float.className = 'call-reaction';
  float.textContent = text;
  float.setAttribute('aria-hidden', 'true');
  element.append(float);
  const timer = setTimeout(() => {
    timers.delete(timer);
    float.remove();
  }, REACTION_SHOW_MS);
  timers.add(timer);
};

const clearReactions = (element, timers) => {
  for (const timer of timers) clearTimeout(timer);
  timers.clear();
  for (const node of element.querySelectorAll('.call-reaction')) node.remove();
};

const textButton = (doc, action, label) => {
  const node = doc.createElement('button');
  node.type = 'button';
  node.className = 'link-btn';
  node.dataset.action = action;
  node.textContent = label;
  return node;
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
  badge.title = t('call.tile.lowerHand');
  badge.setAttribute('aria-label', t('call.tile.lowerHand'));
  return badge;
};

const registerTile = () => {
  const registry = globalThis.customElements;
  if (!registry || registry.get(TAG)) return;

  class CallTile extends globalThis.HTMLElement {
    #video = null;
    #shown = null;
    #name = null;
    #poor = null;
    #hand = null;
    #stats = null;
    #bars = null;
    #reactions = new Set();

    connectedCallback() {
      if (this.#video && this.#shown) showTrack(this.#video, this.#shown);
    }

    disconnectedCallback() {
      queueMicrotask(() => {
        if (this.isConnected) return;
        showTrack(this.#video, null);
        clearReactions(this, this.#reactions);
      });
    }

    get endpoint() {
      return this.dataset.endpoint ?? '';
    }

    get slot() {
      return this.dataset.slot ?? 'camera';
    }

    get videoAspect() {
      return videoAspect(this.#video);
    }

    initialize(endpoint, local, slot = 'camera') {
      if (this.#video) return;
      const screen = slot === 'screen';
      const document = this.ownerDocument;
      this.className = screen ? 'call-tile screen-tile' : 'call-tile';
      this.dataset.endpoint = endpoint;
      this.dataset.slot = slot;
      this.setAttribute('role', 'article');
      this.#video = createVideo(document);
      this.#name = document.createElement('span');
      this.#name.className = 'call-name';
      const menu = createButton('tile-menu', '⋯');
      menu.setAttribute('aria-label', t('call.tile.menu'));
      menu.setAttribute('aria-haspopup', 'true');
      menu.setAttribute('aria-expanded', 'false');
      const bars = document.createElement('button');
      bars.className = 'connection-bars';
      bars.type = 'button';
      bars.dataset.action = 'tile-stats';
      const stats = document.createElement('pre');
      stats.className = 'tile-stats hidden';
      this.#bars = bars;
      this.#stats = stats;
      this.#poor = createButton('audio-only', t('call.tile.poor'));
      this.#poor.classList.add('call-poor', 'hidden');
      this.#hand = createHandBadge(local);
      this.append(this.#video);
      if (!screen) this.append(createAvatar(document));
      this.append(this.#name, bars, menu, stats, this.#poor, this.#hand);
    }

    paintCamera({ track, name, color, line, local, poor, order }) {
      this.classList.toggle('local', local);
      this.#shown = track ?? null;
      paintPerson(this, track, name, color);
      this.#name.textContent = line;
      this.#poor.classList.toggle('hidden', !poor);
      this.#hand.classList.toggle('hidden', !order);
      this.#hand.textContent = order ? `✋ ${order}` : '';
      if (order && !local) {
        this.#hand.setAttribute(
          'aria-label',
          t('call.tile.handRaised', { order }),
        );
      }
    }

    paintScreen(track, text) {
      this.#shown = track ?? null;
      showTrack(this.#video, track);
      this.#name.textContent = text;
    }

    setSpeaking(speaking, level) {
      paintSpeaking(this, speaking, level);
    }

    paintStats({ shown, text, local, count }) {
      this.#stats.classList.toggle('hidden', !shown);
      if (shown) this.#stats.textContent = text;
      this.#bars.classList.toggle('hidden', local);
      const marks = '▮'.repeat(count) + '▯'.repeat(4 - count);
      this.#bars.textContent = marks;
      const label = count
        ? t('call.tile.quality', { count })
        : t('call.tile.quality.none');
      const toggle = t('call.tile.quality.toggle', { label });
      this.#bars.setAttribute('aria-pressed', String(shown));
      this.#bars.setAttribute('aria-label', toggle);
      this.#bars.title = toggle;
    }

    showReaction(text) {
      floatReaction(this, this.#reactions, text);
    }

    clearVideo() {
      this.#shown = null;
      showTrack(this.#video, null);
    }
  }
  registry.define(TAG, CallTile);
};

registerTile();

const createTile = (endpoint, local, slot = 'camera') => {
  registerTile();
  const tile = document.createElement(TAG);
  tile.initialize(endpoint, local, slot);
  return tile;
};

export { createAvatar, createTile, createVideo, paintPerson, streamOf };
export { showTrack, paintSpeaking, floatReaction, clearReactions };
export { textButton };
