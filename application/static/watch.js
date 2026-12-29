import { sizeText } from './recording-files.js';
import { emit } from './view.js';
import { createIcon } from './icons.js';
import { Metacom } from './metacom.js';
import { protectionBoard } from './protection-board.js';
import './protection-notice.js';
import { createPersonalHub } from './personal-hub.js';
import { renderTracks } from './video-metadata.js';
import {
  LATER,
  videoOf,
  hrefOf,
  atTime,
  historyOf,
  rememberPosition,
  inList,
  toggleVideo,
  addToPlaylist,
} from './watch-library.js';
import { unb64u } from './canonical.js';
import { parseLink, parseChatUrl, linkMessage } from './file-links.js';
import { RANGE, watchFileUrl } from './file-watch.js';
import { budgetOf, createViewer } from './file-viewer.js';
import { createSwarmLink } from './file-swarm-link.js';
import { canTranscribe } from './speech.js';
import { bindTranscript, stopTranscription } from './speech-controls.js';
import { Appearance } from './appearance.js';
import { bindLocalPreferences, PREFERENCES_RESET } from './preferences.js';
import { captureLocalPreferences, preferences } from './preferences.js';
import { hasLocalPreferences } from './preferences.js';
import { iceDefaults, readIce } from './ice.js';
import { onCleared } from './site-data.js';
import { startStorageIo } from './storage-owner.js';
import { createSessionClient } from './session-client.js';
import { openSession } from './lock-screen.js';
import { textError, shownError } from './coded-error.js';
import { t } from './locale.js';
import { fill } from './locale-view.js';

const markup = `
<header>
  <a class="link-btn" href="/" translate="no">xxii.chat</a>
  <h1 id="watch-title" data-t="watch.title"></h1>
</header>
<video id="watch-player" controls playsinline hidden></video>
<p id="watch-status" role="status" data-t="watch.opening"></p>
<xxii-protection id="watch-protection"></xxii-protection>
<div class="watch-actions">
  <button
    id="watch-keep"
    class="link-btn watch-icon-action"
    type="button"
    data-watch-action="keep"
    data-t="watch.keep"
    hidden
  ></button>
  <button
    id="watch-remove"
    class="link-btn"
    type="button"
    data-watch-action="remove"
    data-t="watch.remove"
    hidden
  ></button>
  <button
    id="watch-retry"
    class="link-btn"
    type="button"
    data-watch-action="retry"
    data-t="watch.retry"
    hidden
  ></button>
</div>
<div class="watch-actions" id="watch-tools" hidden>
  <button
    id="watch-time"
    class="link-btn"
    type="button"
    data-watch-action="copyTime"
    data-t="watch.copyTime"
    disabled
  ></button>
  <a
    id="watch-discuss"
    class="link-btn"
    data-t="watch.replyTime"
    hidden
  ></a>
  <button
    id="watch-later"
    class="link-btn watch-icon-action"
    type="button"
    data-watch-action="later"
    data-t="watch.later"
    disabled
  ></button>
  <button
    id="watch-playlist"
    class="link-btn"
    type="button"
    data-watch-action="playlist"
    data-t="watch.playlist.add"
    disabled
  ></button>
  <button
    id="watch-transcribe"
    class="link-btn"
    type="button"
    aria-controls="watch-transcript"
    aria-expanded="false"
    data-t="watch.transcript.show"
    hidden
  ></button>
</div>
<div id="watch-transcript" class="speech-transcript" hidden></div>
<div class="watch-actions">
  <a
    id="watch-lists"
    class="link-btn"
    href="/?collection=playlists"
    data-t="watch.lists"
  ></a>
  <a
    id="watch-continue"
    class="link-btn"
    href="/?collection=continueWatching"
    data-t="watch.continue"
  ></a>
</div>
<div id="watch-details" hidden></div>
<p class="muted" data-t="watch.shareNote"></p>
`;

const WATCH_CONTROLS = [
  'player',
  'title',
  'status',
  'keep',
  'remove',
  'retry',
  'tools',
  'discuss',
  'time',
  'later',
  'playlist',
  'transcribe',
  'transcript',
  'details',
];

class WatchView extends globalThis.HTMLElement {
  #controls = null;

  connectedCallback() {
    if (!this.#controls) {
      this.innerHTML = markup;
      fill(this.ownerDocument);
    }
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
    const label = saved ? t('watch.later.remove') : t('watch.later');
    later.replaceChildren(createIcon('bookmark'), label);
    later.setAttribute('aria-pressed', String(saved));
  }

  set libraryReady(ready) {
    this.#controls.later.disabled = !ready;
    this.#controls.playlist.disabled = !ready;
  }

  renderProgress({ name, status, busy, complete, started }) {
    const { title, tools, keep, remove } = this.#controls;
    title.textContent = name;
    this.status = status;
    keep.hidden = false;
    keep.disabled = busy || complete;
    const label = complete ? t('watch.keep.saved') : t('watch.keep');
    keep.replaceChildren(createIcon('download'), label);
    remove.hidden = !started;
    remove.disabled = busy;
    tools.hidden = false;
  }

  showPlayer(source, transcription) {
    const { player, transcribe } = this.#controls;
    player.hidden = false;
    player.src = source;
    transcribe.hidden = !transcription;
  }

  renderDetails(details) {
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

const view = document.querySelector('xxii-watch');
view.querySelector('#watch-protection').board = protectionBoard;
const video = view.player;
const page = parseLink(location.hash) ?? parseChatUrl(location.search);
const params = new URLSearchParams(location.search);
const chat = page?.chat ?? null;
const message = page?.operation ?? null;
let releaseTracks = null;
let posterUrl = '';
let lastSaved = 0;
let watched = false;
const fromUrl = params.get('t');
let initialTime =
  fromUrl !== null && /^\d+(?:\.\d{1,3})?$/.test(fromUrl)
    ? Number(fromUrl)
    : null;
let viewer = null;
let swarmLink = null;
let signals = null;
let stopProtection = null;
let notice = '';
let copyAction = '';
let copyNotice = '';
let workerReady = null;
let personalReady = null;
const personal = createPersonalHub({ report: console.error });
const appearance = new Appearance(window, personal);

const nameOf = () => viewer?.details?.name || t('watch.title');

const videoItem = () => {
  const known = Number.isFinite(video.duration) && video.duration > 0;
  const duration = known ? video.duration : viewer.details?.duration / 1000;
  return videoOf(page.blob, hrefOf(location), nameOf(), duration);
};

const releasePoster = () => {
  if (!posterUrl) return;
  video.removeAttribute('poster');
  URL.revokeObjectURL(posterUrl);
  posterUrl = '';
};

const showPoster = (poster) => {
  releasePoster();
  if (!poster) return;
  const bytes = unb64u(poster);
  posterUrl = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
  video.poster = posterUrl;
};

const paintLater = () => {
  view.libraryReady = personal.mode() === 'replica' && viewer !== null;
  view.watchLater = page ? inList(personal, LATER, page.blob) : false;
};

const paint = () => {
  if (!viewer) {
    view.status = notice || t('watch.opening');
    return;
  }
  const name = nameOf();
  document.title = t('watch.documentTitle', { name });
  const { node, peers, served } = viewer.swarm.stats;
  const taken = t('watch.traffic.in', {
    peers: sizeText(peers),
    node: sizeText(node),
  });
  const given = t('watch.traffic.out', { served: sizeText(served) });
  const { stored, complete, started } = viewer.copy;
  const total = viewer.manifest.chunks.length;
  const saving = copyAction === 'keep';
  const progress =
    saving || started
      ? t(saving ? 'watch.copy.saving' : 'watch.copy.progress', {
          stored,
          total,
          count: stored,
        })
      : '';
  const status = [copyNotice, progress, notice, taken, given]
    .filter(Boolean)
    .join(' · ');
  const busy = Boolean(copyAction);
  view.renderProgress({ name, status, busy, complete, started });
  paintLater();
};

const changeCopy = async (action) => {
  if (!viewer || copyAction) return;
  copyAction = action;
  copyNotice = '';
  paint();
  try {
    await viewer[action]();
  } catch (error) {
    if (action === 'remove') {
      copyNotice = t('watch.copy.removeFailed');
    } else if (error.code === 'file/quota') {
      copyNotice = t('watch.copy.full');
    } else {
      copyNotice = t('watch.copy.stopped');
    }
  } finally {
    copyAction = '';
    paint();
  }
};

view.bindTranscription({
  load: () => video.src,
  language: () => appearance.settings.dictationLanguage,
  setLanguage: (language) => appearance.set('dictationLanguage', language),
});

const worker = async () => {
  sessionStorage.removeItem('xxii:starting');
  const service = navigator.serviceWorker;
  service.addEventListener('message', (event) => {
    const { type, blob } = event.data ?? {};
    const isOwn = type === RANGE && blob === page?.blob;
    if (isOwn && viewer) viewer.serve(event.ports[0]);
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
  const session = createSessionClient({ worker: () => service.controller });
  session.addEventListener('error', ({ detail }) => console.error(detail));
  await openSession(document, session);
  try {
    startStorageIo();
  } catch (error) {
    console.error(error);
  }
  const url = location.origin.replace(/^http/, 'ws');
  const client = Metacom.create(url, { worker: service.controller });
  const connectPersonal = async () => {
    const options = { kind: 'ordinary', proxied: true };
    protectionBoard.watch('personal', client, options);
    await client.open();
    await client.load('localprefs', 'personal');
    await bindLocalPreferences(client, { watch: true });
    await personal.bind(client.api.personal);
    await personal.refresh('video-history');
    if (page) paintLater();
  };
  personalReady = connectPersonal().catch(console.error);
  return client;
};

const SIGN_IN_MS = 5000;
const SIGN_IN_STEP_MS = 250;
const SIGNING = ['idle', 'pending', 'closed'];
let hasAccount = null;

const pause = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const signedIn = async (identity) => {
  const until = Date.now() + SIGN_IN_MS;
  for (;;) {
    const upstream = await identity.upstream().catch(() => null);
    if (upstream?.state === 'authenticated') return true;
    const isSigning = SIGNING.includes(upstream?.state);
    if (!isSigning || Date.now() >= until) return false;
    await pause(SIGN_IN_STEP_MS);
  }
};

const isServedHere = async (client) => {
  try {
    await client.load('identity', 'uplink', 'admission');
    const { identity, uplink, admission } = client.api;
    hasAccount = Boolean(await identity.identity());
    if (!hasAccount) return false;
    const signed = await signedIn(identity);
    if (!signed) return false;
    const node = await uplink.state();
    if (new URL(node.endpoint).origin !== location.origin) return false;
    const view = await admission?.state();
    return view?.state === 'accepted';
  } catch {
    return false;
  }
};

const iceHere = () => {
  const isLoaded = captureLocalPreferences().active();
  if (isLoaded && !hasLocalPreferences(null)) return readIce(preferences);
  if (hasAccount === false) return iceDefaults();
  return { ...iceDefaults(), forceRelay: true };
};

const rightOf = ({ token, chat, operation }) =>
  token ? { token } : { chat, operation };

const joinSwarm = async (workerClient) => {
  const relayOnly = iceHere().forceRelay === true;
  if (relayOnly || !globalThis.RTCPeerConnection) return;
  const url = location.origin.replace(/^http/, 'ws');
  const client = workerClient ?? Metacom.create(url);
  signals = client;
  const proxied = Boolean(workerClient);
  stopProtection = protectionBoard.watch('signal', client, { proxied });
  await client.open();
  await client.load('video');
  if (signals !== client) return void client.close();
  if (!client.api.video) throw textError('error.watch.nodeUnreachable');
  swarmLink = createSwarmLink({
    api: client.api.video,
    client,
    room: page.blob,
    right: rightOf(page),
    swarm: viewer.swarm,
    count: viewer.manifest.chunks.length,
    sizes: viewer.sizes,
  });
};

const leave = () => {
  swarmLink?.close();
  swarmLink = null;
  stopProtection?.();
  stopProtection = null;
  signals?.close();
  signals = null;
  viewer?.close();
};

const showVideo = () => {
  const { details } = viewer;
  if (details) {
    releaseTracks = view.renderDetails(details);
    showPoster(details.poster);
  }
  view.showPlayer(watchFileUrl(page.blob), canTranscribe());
  paint();
};

const nextOnline = () =>
  new Promise((resolve) => {
    window.addEventListener('online', resolve, { once: true });
  });

const dropSignals = (workerClient) => {
  stopProtection?.();
  stopProtection = null;
  if (signals !== workerClient) signals?.close();
  signals = null;
};

const enterSwarm = async (client, served) => {
  const failure = t('watch.swarm.failed');
  let isServed = served;
  let ready = navigator.onLine === false ? nextOnline() : null;
  for (;;) {
    await ready;
    ready = nextOnline();
    isServed ??= await isServedHere(client);
    try {
      await joinSwarm(isServed ? client : null);
      if (notice === failure) notice = '';
      return void paint();
    } catch {
      isServed = null;
      dropSignals(client);
      notice = failure;
      paint();
    }
  }
};

const start = async () => {
  if (!page) throw textError('watch.link.incomplete');
  workerReady ??= worker();
  const client = await workerReady;
  await personalReady;
  const isOffline = navigator.onLine === false;
  const served = isOffline ? null : await isServedHere(client);
  viewer ??= await createViewer({
    page,
    budget: () => budgetOf(video),
    give: navigator.connection?.saveData !== true,
    announce: (sent) => swarmLink?.announce(sent),
    onDrop: (id) => swarmLink?.drop(id),
    onProgress: paint,
  });
  showVideo();
  enterSwarm(client, served);
};

video.addEventListener('error', () => {
  notice = t('watch.playback.waiting');
  view.retryVisible = true;
  paint();
});

video.addEventListener('playing', () => {
  notice = '';
  watched = true;
  view.retryVisible = false;
  paint();
});

video.addEventListener('progress', paint);

const failed = (error) => {
  notice = page ? linkMessage(error) : t('watch.link.incomplete');
  if (viewer) return void paint();
  view.status = notice;
  view.retryVisible = Boolean(page);
};

const retryPlayback = () => {
  notice = '';
  view.retryVisible = false;
  if (video.getAttribute('src')) {
    if (video.currentTime) initialTime = video.currentTime;
    video.load();
    video.play().catch(() => {});
  } else {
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

const savePosition = async () => {
  if (!watched || !viewer) return;
  try {
    const item = videoItem();
    await rememberPosition(personal, item, video.currentTime, video.duration);
  } catch {
    return undefined;
  }
};

view
  .querySelector('#watch-continue')
  .addEventListener('click', async (event) => {
    const { altKey, ctrlKey, shiftKey, metaKey, currentTarget } = event;
    if (altKey || ctrlKey || shiftKey || metaKey) return;
    const { href } = currentTarget;
    event.preventDefault();
    await personalReady;
    await savePosition();
    location.assign(href);
  });

video.addEventListener('loadedmetadata', () => {
  const target = initialTime;
  initialTime = null;
  const seek = (at) => {
    if (!(at > 0)) return;
    video.currentTime = Number.isFinite(video.duration)
      ? Math.min(at, video.duration)
      : at;
  };
  if (target !== null) {
    seek(target);
  } else {
    personalReady
      ?.then(() => historyOf(personal, page.blob))
      .then((item) => {
        if (video.currentTime < 0.5) seek(item?.time);
      })
      .catch(console.error);
  }
  view.enableTimeLink();
  paintDiscuss();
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
    await navigator.clipboard.writeText(atTime(location.href, currentTime()));
    notice = t('watch.time.copied');
  } catch {
    notice = t('watch.time.copyFailed');
  }
  paint();
};
const toggleLater = async () => {
  try {
    await toggleVideo(personal, LATER, videoItem());
    paintLater();
  } catch (error) {
    notice = shownError(error);
    paint();
  }
};
const showPlaylists = () => {
  addToPlaylist(personal, videoItem(), (label) => {
    notice = t('watch.savedTo', { label });
    paint();
  });
};
const actions = {
  keep: () => changeCopy('keep'),
  remove: () => changeCopy('remove'),
  retry: retryPlayback,
  copyTime,
  later: toggleLater,
  playlist: showPlaylists,
};
view.addEventListener('xxii-watch-action', ({ detail }) => actions[detail]?.());
personal.subscribe('video-playlists', () => {
  if (page) paintLater();
});
window.addEventListener('pagehide', () => {
  stopTranscription();
  savePosition();
  releaseTracks?.();
  releasePoster();
  leave();
});
onCleared(() => location.reload());
window.addEventListener(PREFERENCES_RESET, () => {
  stopTranscription();
  releasePoster();
});
start().catch(failed);
