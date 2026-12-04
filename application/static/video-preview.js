import { readShare, POSTER_INDEX } from './video-pieces.js';
import { VideoSwarm } from './video-swarm.js';
import { captureLocalPreferences, PREFERENCES_RESET } from './preferences.js';

const MAX_ACTIVE = 4;
const MAX_QUEUED = 64;
const PREVIEW_MS = 20000;
const queue = new Set();
let active = 0;

const complete = () => {
  active--;
  runQueue();
};

function runQueue() {
  while (active < MAX_ACTIVE && queue.size > 0) {
    const preview = queue.values().next().value;
    queue.delete(preview);
    active++;
    preview
      .load()
      .catch(() => {})
      .finally(complete);
  }
}

const loadPoster = async (share, offline, signal) => {
  const swarm = new VideoSwarm(share);
  const stopped = Promise.withResolvers();
  const stop = () => stopped.resolve(null);
  signal.addEventListener('abort', stop, { once: true });
  const read = async () => {
    await swarm.start({ thumbnail: true, offline });
    if (offline) return swarm.pieces.get(POSTER_INDEX);
    return swarm.getPoster();
  };
  try {
    return await Promise.race([read(), stopped.promise]);
  } finally {
    signal.removeEventListener('abort', stop);
    swarm.close();
  }
};

class VideoPreview extends globalThis.HTMLElement {
  #observer = null;
  #control = null;
  #source = '';
  #stop = () => this.#release();

  connectedCallback() {
    window.addEventListener(PREFERENCES_RESET, this.#stop);
    this.#observer = new IntersectionObserver((entries) => {
      if (!entries.some(({ isIntersecting }) => isIntersecting)) return;
      this.#observer.disconnect();
      if (queue.size >= MAX_QUEUED) return;
      queue.add(this);
      runQueue();
    });
    this.#observer.observe(this.parentElement);
  }

  disconnectedCallback() {
    window.removeEventListener(PREFERENCES_RESET, this.#stop);
    this.#release();
  }

  #release() {
    this.#observer?.disconnect();
    queue.delete(this);
    this.#control?.abort();
    if (this.#source) {
      URL.revokeObjectURL(this.#source);
      this.#source = '';
    }
    this.querySelector('img')?.remove();
  }

  async load() {
    if (!this.isConnected) return;
    const share = readShare(`#${this.dataset.share}`);
    if (!share) return;
    const { active } = captureLocalPreferences();
    if (!active()) return;
    this.#control = new AbortController();
    const signal = AbortSignal.any([
      this.#control.signal,
      AbortSignal.timeout(PREVIEW_MS),
    ]);
    const offline = this.hasAttribute('data-offline');
    const bytes = await loadPoster(share, offline, signal);
    if (!bytes || signal.aborted || !active() || !this.isConnected) return;
    const source = URL.createObjectURL(
      new Blob([bytes], { type: 'image/jpeg' }),
    );
    this.#source = source;
    const image = document.createElement('img');
    image.alt = '';
    const release = () => {
      URL.revokeObjectURL(source);
      if (this.#source === source) this.#source = '';
    };
    image.addEventListener('load', release, { once: true });
    image.addEventListener(
      'error',
      () => {
        release();
        image.remove();
      },
      { once: true },
    );
    this.replaceChildren(image);
    image.src = source;
  }
}

globalThis.customElements.define('xxii-video-preview', VideoPreview);
