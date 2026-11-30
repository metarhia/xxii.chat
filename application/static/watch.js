import { sizeText } from './recording-files.js';
import { plural, emit } from './view.js';
import { VideoSwarm } from './video-swarm.js';
import { readShare, shareUrlOf } from './video-pieces.js';
import { renderTracks } from './video-metadata.js';
import {
  LATER,
  videoOf,
  historyOf,
  rememberPosition,
  inList,
  toggleVideo,
  addToPlaylist,
} from './watch-library.js';
import { videoPath } from './video-range.js';
import { canTranscribe, rememberSpeechLanguage } from './speech.js';
import { bindTranscript, stopTranscription } from './speech-controls.js';
import { read as readSettings } from './app-settings.js';
import { write as writeSettings } from './app-settings.js';

const markup = `
<header>
  <a class="link-btn" href="/">xxii.chat</a>
  <h1 id="watch-title">Shared video</h1>
</header>
<video id="watch-player" controls playsinline hidden></video>
<p id="watch-status" role="status">Connecting to peers…</p>
<div class="watch-actions">
  <button
    id="watch-keep"
    class="link-btn"
    type="button"
    data-watch-action="keep"
    hidden
  >
    keep a copy
  </button>
  <button
    id="watch-retry"
    class="link-btn"
    type="button"
    data-watch-action="retry"
    hidden
  >
    retry playback
  </button>
</div>
<div class="watch-actions" id="watch-tools" hidden>
  <button
    id="watch-time"
    class="link-btn"
    type="button"
    data-watch-action="copyTime"
    disabled
  >
    Copy link at current time
  </button>
  <a id="watch-discuss" class="link-btn" hidden>Reply at current time</a>
  <button
    id="watch-later"
    class="link-btn"
    type="button"
    data-watch-action="later"
  >
    Watch Later
  </button>
  <button
    id="watch-playlist"
    class="link-btn"
    type="button"
    data-watch-action="playlist"
  >
    Add to playlist
  </button>
  <button
    id="watch-transcribe"
    class="link-btn"
    type="button"
    aria-controls="watch-transcript"
    aria-expanded="false"
    hidden
  >
    Show transcript
  </button>
</div>
<div id="watch-transcript" class="speech-transcript" hidden></div>
<div class="watch-actions">
  <a id="watch-lists" class="link-btn" href="/?collection=playlists">
    Playlists
  </a>
  <a
    id="watch-continue"
    class="link-btn"
    href="/?collection=continueWatching"
    data-watch-action="continue"
  >
    Continue Watching
  </a>
</div>
<div id="watch-details" hidden></div>
<p class="muted">This tab shares verified video pieces while open.</p>
`;

const WATCH_CONTROLS = [
  'player',
  'title',
  'status',
  'keep',
  'retry',
  'tools',
  'discuss',
  'time',
  'later',
  'transcribe',
  'transcript',
  'details',
];

class WatchView extends globalThis.HTMLElement {
  #controls = null;

  connectedCallback() {
    if (!this.#controls) this.innerHTML = markup;
    this.#controls ??= Object.fromEntries(
      WATCH_CONTROLS.map((name) => [
        name,
        this.querySelector(`#watch-${name}`),
      ]),
    );
    this.addEventListener('click', this.#click);
  }

  disconnectedCallback() {
    this.removeEventListener('click', this.#click);
    stopTranscription(this);
  }

  #click = ({ target }) => {
    const action = target.closest('[data-watch-action]')?.dataset.watchAction;
    if (!action) return;
    emit(this, 'xxii-watch-action', action);
  };

  get player() {
    return this.#controls.player;
  }

  set status(text) {
    this.#controls.status.textContent = text;
  }

  set retryVisible(visible) {
    this.#controls.retry.hidden = !visible;
  }

  set watchLater(saved) {
    const { later } = this.#controls;
    later.textContent = saved ? 'Remove from Watch Later' : 'Watch Later';
    later.setAttribute('aria-pressed', String(saved));
  }

  renderProgress({ name, status, complete, saving }) {
    const { title, keep, tools } = this.#controls;
    title.textContent = name;
    this.status = status;
    keep.hidden = false;
    keep.disabled = saving || complete;
    keep.textContent = complete ? 'copy saved' : 'keep a copy';
    tools.hidden = false;
  }

  showPlayer(source, transcription) {
    const { player, transcribe } = this.#controls;
    player.hidden = false;
    player.src = source;
    transcribe.hidden = !transcription;
  }

  renderDetails(details) {
    if (details.poster) this.player.poster = details.poster;
    return renderTracks(this.player, this.#controls.details, details);
  }

  bindTranscription(options) {
    const { transcribe, transcript } = this.#controls;
    bindTranscript(transcribe, transcript, options);
  }

  enableTimeLink() {
    this.#controls.time.disabled = false;
  }

  set discussionLink(href) {
    const { discuss } = this.#controls;
    discuss.href = href;
    discuss.hidden = false;
  }
}

globalThis.customElements.define('xxii-watch', WatchView);

const KEEP_BATCH = 4;
const view = document.querySelector('xxii-watch');
const video = view.player;
const share = readShare(location.hash);
const params = new URLSearchParams(location.search);
const chat = params.get('chat');
const message = params.get('message');
let tracksId = '';
let releaseTracks = null;
let lastSaved = 0;
let watched = false;
const fromUrl = params.get('t');
let initialTime =
  fromUrl !== null && /^\d+(?:\.\d{1,3})?$/.test(fromUrl)
    ? Number(fromUrl)
    : null;
let swarm = null;
let controlled = false;
let saving = false;
let notice = '';
let workerReady = null;

const paintLater = () => {
  view.watchLater = inList(LATER, share.id);
};

const paint = (session) => {
  if (!session) return;
  const { pieces, links, received, uploaded } = session;
  const manifest = pieces.manifest;
  if (!manifest) {
    view.status = notice || 'Waiting for a peer with this video…';
    return;
  }
  document.title = `${manifest.name} · xxii.chat`;
  const count = [...links.values()].filter(({ endpoint }) => endpoint).length;
  const peers = plural(count, 'peer', 'peers');
  const copies = pieces.persisted.size;
  const total = manifest.hashes.length;
  const progress = `${copies} / ${total} pieces saved`;
  const transfer = `↓ ${sizeText(received)} · ↑ ${sizeText(uploaded)}`;
  const source = [...links.values()].some(
    ({ full, indices }) => full || indices.size,
  );
  const waiting =
    !source && copies < total ? 'Waiting for a peer with this video…' : '';
  const status = [notice || waiting, peers, progress, transfer]
    .filter(Boolean)
    .join(' · ');
  view.renderProgress({
    name: manifest.name,
    status,
    complete: copies === total,
    saving,
  });
  paintLater();
  if (!controlled || video.getAttribute('src')) return;
  if (manifest.details && tracksId !== pieces.id) {
    tracksId = pieces.id;
    releaseTracks = view.renderDetails(manifest.details);
  }
  view.showPlayer(videoPath(pieces.id), canTranscribe());
};

view.bindTranscription({
  load: () => video.src,
  language: () => readSettings(localStorage).dictationLanguage,
  setLanguage: (dictationLanguage) => {
    const settings = readSettings(localStorage);
    if (writeSettings(localStorage, { ...settings, dictationLanguage })) {
      rememberSpeechLanguage(dictationLanguage);
    }
  },
});

const serve = (port, session) => {
  const manifest = session.pieces.manifest;
  let open = true;
  port.onmessage = async ({ data }) => {
    if (data.type === 'cancel') {
      open = false;
      port.close();
      return;
    }
    try {
      if (!manifest) throw new Error('Waiting for the video details.');
      if (data.type === 'stat') {
        port.postMessage({ size: manifest.size, mime: manifest.mime });
        return;
      }
      if (data.type !== 'read') throw new Error('Invalid video request.');
      const { index } = data;
      const bytes = await session.get(index);
      if (!open) return;
      const copy = bytes.slice(0);
      port.postMessage({ bytes: copy }, [copy]);
      for (
        let i = index + 1;
        i <= index + 2 && i < manifest.hashes.length;
        i++
      ) {
        if (!session.pieces.has(i)) session.get(i).catch(() => {});
      }
    } catch (error) {
      if (open) port.postMessage({ error: error.message });
    }
  };
};

const worker = async () => {
  sessionStorage.removeItem('xxii:starting');
  const service = navigator.serviceWorker;
  service.addEventListener('message', (event) => {
    const { type, id } = event.data ?? {};
    if (type === 'xxii:video-range' && id === share.id && swarm) {
      serve(event.ports[0], swarm);
    }
  });
  const registration = await service.getRegistration();
  if (!registration?.active) {
    await service.register('/worker.js', {
      type: 'module',
      updateViaCache: 'none',
    });
  }
  await service.ready;
  if (!service.controller) {
    await new Promise((resolve) => {
      service.addEventListener('controllerchange', resolve, { once: true });
    });
  }
  controlled = true;
  if (swarm) paint(swarm);
};

const start = async () => {
  if (!share) throw new Error('This video link is incomplete.');
  swarm = new VideoSwarm({ ...share, update: paint });
  workerReady ??= worker();
  await Promise.all([workerReady, swarm.start()]);
};

const keepCopy = async () => {
  if (!swarm || saving) return;
  saving = true;
  notice = 'Saving a full copy';
  paint(swarm);
  const { pieces } = swarm;
  try {
    const total = pieces.manifest.hashes.length;
    for (let first = 0; first < total; first += KEEP_BATCH) {
      const batch = [];
      const end = Math.min(total, first + KEEP_BATCH);
      for (let index = first; index < end; index++) {
        if (pieces.persisted.has(index)) continue;
        batch.push(
          swarm.get(index).then(async (bytes) => {
            if (!pieces.persisted.has(index)) await pieces.put(index, bytes);
            if (!pieces.persisted.has(index)) {
              throw new Error('Browser storage could not save the whole copy.');
            }
          }),
        );
      }
      await Promise.all(batch);
    }
    notice = '';
  } catch (error) {
    notice = error.message;
  } finally {
    saving = false;
    paint(swarm);
  }
};

video.addEventListener('error', () => {
  notice = 'Playback paused while waiting for video pieces.';
  view.retryVisible = true;
  paint(swarm);
});

video.addEventListener('playing', () => {
  notice = '';
  view.retryVisible = false;
  paint(swarm);
});

const failed = (error) => {
  if (swarm?.pieces.manifest && controlled) {
    notice = error.message;
    paint(swarm);
    return;
  }
  view.status = error.message;
  view.retryVisible = Boolean(share);
};

const retryPlayback = () => {
  notice = '';
  view.retryVisible = false;
  if (video.getAttribute('src')) {
    if (video.currentTime) initialTime = video.currentTime;
    video.load();
    video.play().catch(() => {});
  } else {
    swarm?.close();
    start().catch(failed);
  }
};

const currentTime = () =>
  Math.max(0, Math.round(video.currentTime * 1000) / 1000);

const paintDiscuss = () => {
  if (!chat || !message) return;
  const reply = new URLSearchParams({
    chat,
    message,
    at: String(currentTime()),
  });
  view.discussionLink = `/?${reply}`;
};

const savePosition = () => {
  if (!watched || !swarm?.pieces.manifest) return;
  const { name } = swarm.pieces.manifest;
  try {
    rememberPosition(share, name, video.currentTime, video.duration);
  } catch {
    return;
  }
};

video.addEventListener('loadedmetadata', () => {
  const target = initialTime ?? historyOf(share)?.time ?? 0;
  initialTime = null;
  if (target > 0) {
    video.currentTime = Number.isFinite(video.duration)
      ? Math.min(target, video.duration)
      : target;
  }
  view.enableTimeLink();
  paintDiscuss();
});
video.addEventListener('playing', () => {
  watched = true;
});
video.addEventListener('timeupdate', () => {
  paintDiscuss();
  if (Date.now() - lastSaved < 3000) return;
  lastSaved = Date.now();
  savePosition();
});
video.addEventListener('pause', savePosition);
video.addEventListener('ended', savePosition);
const copyTime = async () => {
  try {
    const url = shareUrlOf(share.room, share.id, { time: currentTime() });
    await navigator.clipboard.writeText(url);
    notice = 'Timestamp link copied.';
  } catch {
    notice = 'Could not copy the timestamp link.';
  }
  paint(swarm);
};
const toggleLater = () => {
  try {
    const { name } = swarm.pieces.manifest;
    toggleVideo(LATER, videoOf(share, name));
    paintLater();
  } catch (error) {
    notice = error.message;
    paint(swarm);
  }
};
const showPlaylists = () => {
  addToPlaylist(share, swarm.pieces.manifest.name, (label) => {
    notice = `Saved to ${label}`;
    paint(swarm);
  });
};
const actions = {
  keep: keepCopy,
  retry: retryPlayback,
  copyTime,
  later: toggleLater,
  playlist: showPlaylists,
  continue: savePosition,
};
view.addEventListener('xxii-watch-action', ({ detail }) => actions[detail]?.());
window.addEventListener('storage', () => {
  if (share) paintLater();
});
window.addEventListener('pagehide', () => {
  stopTranscription();
  savePosition();
  releaseTracks?.();
  swarm?.close();
});
start().catch(failed);
