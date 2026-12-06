import { userName } from './names.js';
import { ParticipantVolume } from './call-volume.js';
import { TileMenu } from './call-tile-menu.js';
import { dismissMenu, isInMenu } from './overlays.js';
import { peerOf, colorOf } from './avatar.js';
import { statsText } from './call-stats.js';
import { liveOf, shownOf, trackOf } from './members.js';
import { MediaCapture, CallLevels, isMobile } from './media.js';
import { pausesCameraInBackground } from './media.js';
import { requestCallNotifications } from './notifications.js';
import { notificationClient } from './notifications.js';
import { ViewHints } from './view-hints.js';
import { CallRecording } from './call-record.js';
import { Streaming } from './streaming.js';
import { createSide } from './call-side.js';
import { createRecordPanel } from './record-panel.js';
import { createPrejoin } from './call-prejoin.js';
import { createLobby } from './call-lobby.js';
import { createCallScreen } from './call-view.js';
import { createMini } from './mini-call.js';
import { createPip } from './pip-call.js';
import { createIncoming } from './incoming-call.js';
import { createPeople } from './call-people.js';
import { createKnocks } from './call-knocks.js';
import { PHONE, textOf } from './view.js';
import { Studio, createStudioPanel } from './studio.js';
import { CALL_LAYOUTS, STRIP_POSITIONS } from './call-layout.js';
import { tileId, callLayout } from './call-layout.js';
import { cameraPictureOf } from './layout.js';
import { createStageView } from './call-stage-view.js';
import { createTile, streamOf } from './call-tile.js';
import { isReaction } from './call-hands.js';
import { orderOf, createLimiter } from './call-hands.js';
import { takeReaction, createAutoLower, stepAutoLower } from './call-hands.js';
import { shortcutOf, isTalkKey, createTalk, stepTalk } from './call-keys.js';
import { CallControls, createSharing } from './call-controls.js';
import { pipSupported, PIP_MISSING } from './call-controls.js';
import { timeText } from './recording-files.js';
import { DEFAULTS, createToast, addToast } from './call-settings.js';
import { showsToast, toastText } from './call-settings.js';
import './call-status.js';
import { DEFAULTS as APP_DEFAULTS, ringGainOf } from './app-settings.js';
import { TONE_HZ, audioContext, closeContext } from './ringtone.js';
import { shapeBeat } from './ringtone.js';
import { titleOf } from './call-settings.js';

const LEAVE_RECORDING =
  'You are recording this call. Stop the recording and leave?';
const LEAVE_LIVE = 'You are live. Stop the stream and leave?';
const LEAVE_BOTH = 'You are recording and live. Stop both and leave?';

const leaveText = (isRecording, isLive) => {
  if (isRecording && isLive) return LEAVE_BOTH;
  return isLive ? LEAVE_LIVE : LEAVE_RECORDING;
};

const LOCKED = 'Call is locked';
const FULL = 'Call is full';
const ADMISSION = {
  open: { token: 'join', other: 'join' },
  link: { token: 'join', other: 'lobby' },
  approval: { token: 'lobby', other: 'lobby' },
};
const RING_MS = 1600;
const RING_PATTERN = [280, 120, 280, 920];
const PIP_SIZE = { width: 360, height: 300 };
const STOP_RECORDING = 'Stop the recording?';
const STAGE_ONLY = ['fullscreen', 'layout', 'shortcuts'];

const ACTIONS = {
  mic: (stage) => stage.toggle('mic'),
  camera: (stage) => stage.toggle('camera'),
  share: (stage) => stage.share(),
  'capture-local': (stage) => stage.captureLocal(),
  'screen-motion': (stage) => stage.media?.toggleScreenMotion(),
  'stop-screen': (stage) => stage.media?.stopScreen(),
  join: (stage) => stage.join(),
  cancel: (stage) => stage.cancel(),
  leave: (stage) => stage.leave(),
  back: (stage) => stage.collapse(),
  fullscreen: (stage) => stage.fullscreen(),
  'stats-overlay': (stage) => stage.toggleStats(),
  'hide-self': (stage) => stage.toggleView('hideSelf'),
  'hide-no-video': (stage) => stage.toggleView('hideNoVideo'),
  hand: (stage) => stage.toggleHand(),
  'opt-out': (stage) => stage.toggleOptOut(),
  record: (stage) => stage.toggleRecord(),
  'record-pause': (stage) => stage.recording?.togglePause(),
  'record-panel': (stage) => stage.toggleTab('record'),
  studio: (stage) => stage.toggleTab('studio'),
  'go-live': (stage) => stage.streaming?.toggle(),
  'stop-live': (stage) => stage.streaming?.stop(),
  'record-background': (stage) => stage.recording?.resetBackground(),
  recordings: (stage) => stage.hooks.recordings(),
  layout: (stage) => stage.nextLayout(),
  pip: (stage) => stage.openPip(),
  'pip-back': (stage) => stage.closePip(true),
  expand: (stage) => stage.expand(),
  'switch-camera': (stage) => stage.media?.switchCamera(),
  people: (stage) => stage.toggleTab('people'),
  chat: (stage) => stage.toggleTab('chat'),
  'search-chat': (stage) => stage.hooks.search(),
  'close-sheet': (stage) => stage.closeSide(),
  settings: (stage) => stage.hooks.settings(),
  shortcuts: (stage) => stage.controls?.showShortcuts(),
};

const HOST_ACTIONS = {
  'ask-mute': (stage, endpoint) => {
    const person = stage.personOf(endpoint);
    const action = person?.mic === false ? 'unmute' : 'mute';
    return stage.command(action, endpoint);
  },
  'stop-camera': (stage, endpoint) => stage.command('stopCamera', endpoint),
  'stop-remote-screen': (stage, endpoint) =>
    stage.command('stopScreen', endpoint),
  spotlight: (stage, endpoint) => {
    const value = stage.spotlight === endpoint ? '' : endpoint;
    return stage.command('spotlight', '', value);
  },
  promote: (stage, endpoint) => stage.command('promote', endpoint),
  demote: (stage, endpoint) => stage.command('demote', endpoint),
  remove: (stage, endpoint) => stage.command('remove', endpoint),
  'move-to-stage': (stage, endpoint) => stage.command('stage', endpoint, true),
  'move-to-backstage': (stage, endpoint) =>
    stage.command('stage', endpoint, false),
  'mute-all': (stage) => stage.command('muteAll'),
  'lower-hand': (stage, endpoint) => stage.command('lowerHand', endpoint),
  'lower-hands': (stage) => stage.command('lowerHands'),
  lock: (stage) => stage.command(stage.locked ? 'unlock' : 'lock'),
  end: (stage) => stage.endForAll(),
  'accept-unmute': (stage) => stage.acceptUnmute(),
};

const REMOTE_REQUEST = {
  mute: (nick) => `${nick} muted you`,
  stopCamera: (nick) => `${nick} stopped your camera`,
  stopScreen: (nick) => `${nick} stopped your screen`,
};

const BLOCKED = ['locked', 'full'];

const admissionOf = (preview, token) => {
  if (!preview) return { action: 'join', reason: '' };
  const direct = preview.kind === 'direct';
  if (direct || preview.admin === true) return { action: 'join', reason: '' };
  if (preview.locked === true) return { action: 'locked', reason: LOCKED };
  const rule = ADMISSION[preview.policy] ?? ADMISSION.link;
  const action = token ? rule.token : rule.other;
  const blocked = action === 'join' && preview.full === true;
  if (blocked) return { action: 'full', reason: FULL };
  return { action, reason: '' };
};

const setCall = (root, mode) => {
  if (!root) return;
  if (typeof root.setCall === 'function') {
    root.setCall(mode);
    return;
  }
  if (mode) root.dataset.call = mode;
  else root.removeAttribute('data-call');
};

const setSide = (root, name) => {
  if (!root) return;
  if (typeof root.setSide === 'function') {
    root.setSide(name);
    return;
  }
  if (name) root.dataset.side = name;
  else root.removeAttribute('data-side');
};

const createCallSide = (hasStudio) => {
  const panes = [createPeople(), createRecordPanel()];
  if (hasStudio) panes.push(createStudioPanel());
  return createSide(hasStudio, ...panes);
};

const isControl = (element) =>
  Boolean(element?.closest?.('button, select, input, a'));

const isBeside = (element) =>
  Boolean(element?.closest?.('#chat-view, .sidebar, .panel'));

const isChatText = (element, isText) =>
  Boolean(element?.closest?.('#chat-view')) && isText(element);

const copyStyles = (target) => {
  const { dataset } = document.documentElement;
  for (const name of ['theme', 'text', 'density']) {
    if (dataset[name]) target.documentElement.dataset[name] = dataset[name];
  }
  for (const sheet of document.styleSheets) {
    try {
      const rules = Array.from(sheet.cssRules, (rule) => rule.cssText);
      const style = target.createElement('style');
      style.textContent = rules.join('\n');
      target.head.append(style);
    } catch {
      if (!sheet.href) continue;
      const link = target.createElement('link');
      link.rel = 'stylesheet';
      link.href = sheet.href;
      target.head.append(link);
    }
  }
};

const notify = async (registration, title, options) => {
  if (!options.data?.clientId) return false;
  try {
    await registration.showNotification(title, options);
    return true;
  } catch {
    return false;
  }
};

const dismissNotes = (tag) => {
  const run = async () => {
    if (tag === '') return;
    const worker = globalThis.navigator?.serviceWorker;
    if (!worker?.ready) return;
    const registration = await worker.ready;
    if (typeof registration.getNotifications !== 'function') return;
    const notes = await registration.getNotifications({ tag });
    for (const note of notes) note.close();
  };
  run().catch(() => undefined);
};

class RingAlert {
  constructor(hooks) {
    this.hooks = hooks;
    this.generation = 0;
    this.call = '';
    this.chat = '';
    this.nick = '';
    this.tag = '';
    this.noteError = '';
    this.context = null;
    this.oscillator = null;
    this.gain = null;
    this.pulse = 0;
    this.peak = 0;
    this.vibe = 0;
    this.root = null;
  }

  show(ring) {
    this.stop();
    this.generation += 1;
    const call = textOf(ring.call);
    if (call === '') return;
    this.call = call;
    this.chat = textOf(ring.chat);
    this.nick = textOf(ring.nick);
    this.tag = `${call}:${textOf(ring.tab)}`;
    this.noteError = '';
    this.root = createIncoming(this.nick);
    this.root.addEventListener('xxii-call-action', ({ detail }) => {
      this.onAction(detail.action);
    });
    document.body.append(this.root);
    const generation = this.generation;
    const settings = this.hooks.preferences?.() ?? APP_DEFAULTS;
    this.peak = settings.ring ? ringGainOf(settings.ringVolume) : 0;
    if (this.peak > 0) this.play(generation).catch(() => undefined);
    this.buzz();
    this.alert();
  }

  stop(call = '') {
    const current = this.call;
    if (current === '') return;
    if (call !== '' && call !== current) return;
    const tag = this.tag;
    this.generation += 1;
    this.call = '';
    this.chat = '';
    this.nick = '';
    this.tag = '';
    this.noteError = '';
    this.root?.remove();
    this.root = null;
    this.silence();
    this.quiet();
    dismissNotes(tag);
  }

  onAction(action) {
    if (this.call === '') return;
    if (action === 'decline') {
      this.hooks.decline();
      return;
    }
    const answering = action === 'video' || action === 'audio';
    if (answering) this.hooks.answer(action);
  }

  onVisibility() {
    if (this.call === '') return;
    if (document.hidden) {
      this.alert();
      return;
    }
    dismissNotes(this.tag);
  }

  setNotice(text) {
    this.root?.setNotice(text);
  }

  async play(generation) {
    const Context = audioContext();
    if (!Context) {
      this.setNotice('sound is unavailable');
      return;
    }
    let context = null;
    try {
      context = new Context();
    } catch {
      if (this.generation === generation) {
        this.setNotice('sound is unavailable');
      }
      return;
    }
    if (this.generation !== generation) {
      closeContext(context);
      return;
    }
    if (context.state === 'suspended') {
      try {
        await context.resume();
      } catch {
        if (this.generation === generation) this.setNotice('sound is blocked');
        closeContext(context);
        return;
      }
    }
    if (this.generation !== generation) {
      closeContext(context);
      return;
    }
    this.context = context;
    if (context.state !== 'running') {
      this.setNotice('sound is blocked');
      return;
    }
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = TONE_HZ;
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start();
    if (this.generation !== generation) {
      oscillator.stop();
      closeContext(context);
      if (this.context === context) this.context = null;
      return;
    }
    this.oscillator = oscillator;
    this.gain = gain;
    this.pulse = setInterval(() => this.beat(), RING_MS);
    this.beat();
  }

  beat() {
    const gain = this.gain;
    const context = this.context;
    const live = gain && context && context.state === 'running';
    if (!live) return;
    shapeBeat(gain, context.currentTime, this.peak);
  }

  silence() {
    if (this.pulse) clearInterval(this.pulse);
    this.pulse = 0;
    const oscillator = this.oscillator;
    this.oscillator = null;
    this.gain = null;
    if (oscillator) oscillator.stop();
    const context = this.context;
    this.context = null;
    closeContext(context);
  }

  buzz() {
    const vibrate = globalThis.navigator?.vibrate;
    if (typeof vibrate !== 'function') return;
    const call = this.call;
    const tick = () => {
      if (this.call !== call) return;
      vibrate.call(globalThis.navigator, RING_PATTERN);
    };
    tick();
    this.vibe = setInterval(tick, RING_MS);
  }

  quiet() {
    if (this.vibe) clearInterval(this.vibe);
    this.vibe = 0;
    const vibrate = globalThis.navigator?.vibrate;
    if (typeof vibrate !== 'function') return;
    vibrate.call(globalThis.navigator, 0);
  }

  alert() {
    const call = this.call;
    const tag = this.tag;
    const nick = this.nick;
    const run = async () => {
      if (call === '' || this.call !== call || !document.hidden) return;
      const settings = this.hooks.preferences?.() ?? APP_DEFAULTS;
      if (!settings.notifyCalls) return;
      const Notify = globalThis.Notification;
      const worker = globalThis.navigator?.serviceWorker;
      const ready = typeof Notify === 'function' && worker?.ready;
      if (!ready || Notify.permission !== 'granted') return;
      const registration = await worker.ready;
      if (this.call !== call || !document.hidden) return;
      const clientId = await notificationClient(registration.active);
      if (this.call !== call || !document.hidden) return;
      const data = { clientId };
      const title = `${userName(nick) || 'Someone'} is calling`;
      const loud = { tag, data, renotify: true };
      const didLoud = await notify(registration, title, loud);
      if (this.call !== call) return;
      if (didLoud) {
        this.noteError = '';
        return;
      }
      const quiet = { tag, data };
      const didQuiet = await notify(registration, title, quiet);
      if (this.call !== call) return;
      if (didQuiet) {
        this.noteError = '';
        return;
      }
      const active = registration.active;
      if (!active) {
        this.noteError = 'showNotification failed';
        return;
      }
      active.postMessage({ type: 'xxii:ring', title, tag });
      this.noteError = 'posted to worker';
    };
    run().catch(() => undefined);
  }
}

class CallStage {
  #onKey = null;
  #people = [];
  #byEndpoint = new Map();
  #onPhase = null;
  #onTrack = null;
  #onRelay = null;
  #onRoster = null;
  #listening = false;
  #onNotice = null;
  #onQuality = null;
  #onStats = null;
  #onDenied = null;
  #onRequest = null;
  #onRemoved = null;
  #onMessage = null;
  #onKeyUp = null;
  #onBlur = null;
  #onClick = null;
  #onPipClose = null;

  constructor(root, hooks) {
    this.root = root;
    this.hooks = hooks;
    this.session = null;
    this.media = null;
    this.token = '';
    this.chat = '';
    this.mode = '';
    this.joining = false;
    this.host = null;
    this.mini = null;
    this.people = [];
    this.lobby = [];
    this.preview = null;
    this.isAdmin = false;
    this.hostPeer = '';
    this.policy = '';
    this.locked = false;
    this.joinBackstage = false;
    this.prompt = '';
    this.kind = '';
    this.mediaNote = '';
    this.knocks = null;
    this.remote = new Map();
    this.audios = new Map();
    this.soundBlocked = false;
    this.volume = null;
    this.tileMenu = null;
    this.controls = null;
    this.tab = 'chat';
    this.sideOpen = true;
    this.started = 0;
    this.durationTimer = null;
    this.stats = new Map();
    this.statsShown = new Set();
    this.statsHidden = new Set();
    this.statsAll = false;
    this.viewHints = null;
    this.recording = null;
    this.confirming = false;
    this.studio = null;
    this.streaming = null;
    this.quality = new Map();
    this.qualityNotices = [];
    this.levels = null;
    this.layout = 'auto';
    this.cameraPicture = cameraPictureOf({ placement: 'bubble' });
    this.strip = 'bottom';
    this.hideSelf = false;
    this.hideNoVideo = false;
    this.pin = '';
    this.spotlight = '';
    this.resizeTimer = null;
    this.trackListeners = new Map();
    this.hands = new Map();
    this.preferences = DEFAULTS;
    this.sheet = '';
    this.wakeRequest = null;
    this.wakeLock = null;
    this.toast = createToast();
    this.status = null;
    this.onVisibility = () => this.updateVisibility();
    this.phone = null;
    this.onPhone = () => this.updatePhone();
    this.lowerState = createAutoLower();
    this.sendLimiter = createLimiter();
    this.limiters = new Map();
    this.pip = null;
    this.talk = createTalk();
    this.#onKey = (event) => this.onKey(event);
    this.#onPhase = (phase) => this.onPhase(phase);
    this.#onTrack = (payload) => this.onRemoteTrack(payload);
    this.#onRelay = (endpoint) => this.onRelay(endpoint);
    this.#onRoster = (state) => this.onCallState(state);
    this.#onNotice = (text) => {
      if (!this.qualityNotices.includes(text)) this.qualityNotices.push(text);
      this.showNote(this.media?.note || '');
    };
    this.#onQuality = (quality) => this.onQuality(quality);
    this.#onStats = ({ endpoint, stats }) => {
      if (!this.session || !this.tileList().includes(endpoint)) return;
      this.stats.set(endpoint, stats);
      this.paintStats(endpoint);
    };
    this.#onDenied = () => {
      this.hooks.notice?.('The admin did not let you in');
    };
    this.#onRequest = (data) => {
      this.onRequest(data).catch((error) => this.hooks.fail(error));
    };
    this.#onRemoved = (data) => this.onRemoved(data);
    this.#onMessage = (payload) => this.onPeerMessage(payload);
    this.#onKeyUp = (event) => this.onKeyUp(event);
    this.#onBlur = () => this.talkStep('blur');
    this.#onClick = (event) => this.onClick(event);
    this.#onPipClose = () => this.closePip(false);
  }

  attach(session, token, camera = true) {
    this.detach();
    this.session = session;
    this.token = token;
    this.chat = session.chat;
    this.volume = new ParticipantVolume(
      this.#onNotice,
      null,
      this.hooks.personal ?? null,
    );
    this.tileMenu = new TileMenu(this);
    this.controls = new CallControls(this);
    this.media = new MediaCapture();
    this.status =
      this.root?.callStatus ?? document.querySelector('xxii-call-status');
    this.phone = matchMedia(PHONE);
    this.preferences = this.hooks.preferences.settings;
    this.recording = new CallRecording(this, this.preferences);
    if (typeof MediaRecorder === 'function') this.studio = new Studio(this);
    this.streaming = new Streaming(this);
    this.media.cameraOn = camera && !this.preferences.joinCameraOff;
    this.media.micOn = !this.preferences.joinMicOff;
    this.media.noise = this.preferences.noise;
    this.media.mirrorOn = this.preferences.mirror;
    this.media.mirrorState = this.preferences.mirror ? '' : 'off';
    this.media.onChange = () => this.onMedia();
    this.media.onLevel = (level) => this.paintLevel(level);
    this.levels = new CallLevels(session, this.media, () => this.people);
    this.levels.on('levels', () => {
      this.paintSpeaking();
      this.checkAutoLower();
    });
    this.levels.on('speaker', () => this.renderTiles());
    this.levels.on('notice', this.#onNotice);
    session.on('state', this.#onPhase);
    session.on('roster', this.#onRoster);
    session.on('track', this.#onTrack);
    session.on('relay', this.#onRelay);
    session.on('notice', this.#onNotice);
    session.on('quality', this.#onQuality);
    session.on('stats', this.#onStats);
    session.on('denied', this.#onDenied);
    session.on('request', this.#onRequest);
    session.on('removed', this.#onRemoved);
    session.on('message', this.#onMessage);
    this.hands = new Map();
    this.lowerState = createAutoLower();
    this.sendLimiter = createLimiter();
    this.limiters = new Map();
    this.viewHints = new ViewHints(
      (endpoint, hint) => session.setViewHint(endpoint, hint),
      this.#onNotice,
    );
    this.talk = createTalk();
    document.addEventListener('keydown', this.#onKey, true);
    document.addEventListener('keyup', this.#onKeyUp, true);
    document.addEventListener('visibilitychange', this.onVisibility);
    this.phone.addEventListener?.('change', this.onPhone);
    window.addEventListener('blur', this.#onBlur);
    this.#listening = true;
    this.mount('prejoin');
    this.media.openPreview().catch((error) => this.hooks.fail(error));
  }

  detach() {
    const session = this.session;
    this.streaming?.dispose();
    this.streaming = null;
    this.recording?.dispose();
    this.recording = null;
    this.studio?.dispose();
    this.studio = null;
    this.releaseWake();
    this.hooks.closeSearch?.();
    this.closeSheet();
    this.hooks.popLayer('call');
    this.toast = createToast();
    this.status?.hideToast();
    this.closePip(false);
    if (session) {
      session.off('state', this.#onPhase);
      session.off('roster', this.#onRoster);
      session.off('track', this.#onTrack);
      session.off('relay', this.#onRelay);
      session.off('notice', this.#onNotice);
      session.off('quality', this.#onQuality);
      session.off('stats', this.#onStats);
      session.off('denied', this.#onDenied);
      session.off('request', this.#onRequest);
      session.off('removed', this.#onRemoved);
      session.off('message', this.#onMessage);
    }
    this.tileMenu?.stop();
    this.tileMenu = null;
    this.controls?.stop();
    this.controls = null;
    this.stopDuration();
    this.tab = 'chat';
    this.sideOpen = true;
    this.started = 0;
    this.volume?.stop();
    this.volume = null;
    this.stats.clear();
    this.statsShown.clear();
    this.statsHidden.clear();
    this.statsAll = false;
    this.levels?.stop();
    this.levels = null;
    this.stopLayout();
    for (const track of this.trackListeners.keys()) this.unwatchTrack(track);
    this.pin = '';
    this.spotlight = '';
    this.viewHints?.stop();
    this.viewHints = null;
    this.quality.clear();
    this.qualityNotices.length = 0;
    if (this.#listening) {
      document.removeEventListener('keydown', this.#onKey, true);
      document.removeEventListener('keyup', this.#onKeyUp, true);
      document.removeEventListener('visibilitychange', this.onVisibility);
      this.phone.removeEventListener?.('change', this.onPhone);
      window.removeEventListener('blur', this.#onBlur);
      this.#listening = false;
    }
    this.talkStep('cancel');
    if (this.media) this.media.stop();
    this.media = null;
    this.session = null;
    this.mode = '';
    this.joining = false;
    this.undockChat();
    this.host?.remove();
    this.host = null;
    this.mini?.remove();
    this.mini = null;
    this.stopAudios();
    this.soundBlocked = false;
    this.people = [];
    this.lobby = [];
    this.preview = null;
    this.isAdmin = false;
    this.hostPeer = '';
    this.policy = '';
    this.locked = false;
    this.joinBackstage = false;
    this.prompt = '';
    this.kind = '';
    this.mediaNote = '';
    this.surface = null;
    this.side = null;
    this.knocks?.remove();
    this.knocks = null;
    this.remote = new Map();
    setCall(this.root, '');
    this.hooks.closed();
    this.hooks.changed();
  }

  mount(mode) {
    this.tileMenu?.close(false);
    this.mode = mode;
    this.ensureHost();
    this.host.classList.remove('hidden');
    const title = this.hooks.titleOf(this.chat);
    this.stopLayout();
    this.stopDuration();
    this.undockChat();
    const view = this.viewOf(mode, title);
    this.surface = view;
    this.host.replaceChildren(view);
    if (mode === 'call') this.dockChat();
    setCall(this.root, mode);
    this.hooks.mounted?.(mode);
    this.closePip(false);
    this.mini?.remove();
    this.mini = null;
    this.parkAudios();
    if (mode === 'prejoin') this.onMedia();
    if (mode === 'call') {
      this.startDuration();
      this.updatePhone();
      this.updateVisibility();
      this.fillSelects();
      this.levels?.start();
      this.observeLayout();
      this.syncControls();
      this.paintPrompt();
      this.showNote(this.media?.note || '');
      this.renderTiles();
      this.paintPeople();
      this.paintRecording();
      this.paintLive();
      this.paintBackstage();
      this.studio?.paint();
      this.syncSide();
      this.hooks.focusChat(this.chat);
      this.hooks.changed();
    }
  }

  showLobby() {
    this.joining = false;
    this.mount('lobby');
  }

  showCall(state) {
    if (state && !this.personOf(this.session?.endpoint)) {
      this.onCallState(state);
    }
    const entering = this.mode === 'prejoin' || this.mode === 'lobby';
    this.joining = false;
    this.mount('call');
    if (entering) this.pushTracks();
  }

  collapse() {
    if (this.mode !== 'call') return;
    this.tileMenu?.close(false);
    this.hooks.closeSearch?.();
    this.closeSheet();
    this.hooks.popLayer('call');
    this.mode = 'mini';
    this.surface = null;
    this.stopLayout();
    this.stopDuration();
    this.undockChat();
    this.host.classList.add('hidden');
    this.host.replaceChildren();
    setCall(this.root, 'mini');
    this.mini = createMini();
    this.mini.addEventListener('click', (event) => this.onMiniClick(event));
    document.body.append(this.mini);
    this.syncControls();
    this.showNote(this.media?.note || '');
    this.paintMini();
    this.updateViewHints();
    this.hooks.changed();
  }

  updatePhone() {
    if (this.mode !== 'call') return;
    if (this.phone?.matches) {
      this.hooks.pushLayer('call');
    } else {
      this.closeSheet();
      this.hooks.popLayer('call');
    }
    this.renderTiles();
    this.syncSide();
  }

  get inCall() {
    return this.mode === 'call' || this.mode === 'mini';
  }

  get shownTab() {
    if (this.mode !== 'call') return '';
    if (this.phone?.matches) return this.sheet;
    return this.sideOpen ? this.tab : '';
  }

  get programPanel() {
    const tab = this.shownTab;
    return tab === 'record' || tab === 'studio' ? tab : '';
  }

  isPanelShown(name) {
    return this.shownTab === name;
  }

  hasTab(name) {
    return name !== 'studio' || Boolean(this.studio);
  }

  dockChat() {
    const side = createCallSide(Boolean(this.studio));
    this.side = side;
    side.addEventListener('xxii-call-tab-select', ({ detail }) =>
      this.selectTab(detail),
    );
    this.host.append(side);
    this.root?.dockChat?.(side);
  }

  undockChat() {
    this.root?.releaseChat?.(this.host);
    this.side = null;
  }

  selectTab(name) {
    if (this.mode !== 'call' || !this.hasTab(name)) return;
    this.tab = name;
    if (this.phone?.matches) {
      if (this.sheet === name) return;
      this.openSheet(name);
      return;
    }
    this.sideOpen = true;
    this.syncSide();
  }

  closeSide() {
    if (this.mode !== 'call') return;
    if (this.phone?.matches) return void this.closeSheet();
    this.sideOpen = false;
    this.syncSide();
  }

  toggleTab(name) {
    if (this.shownTab === name) this.closeSide();
    else this.selectTab(name);
  }

  closeProgramPanel() {
    if (this.phone?.matches || !this.programPanel) return false;
    this.closeSide();
    return true;
  }

  syncSide() {
    const shown = this.shownTab;
    if (shown) setSide(this.root, shown);
    else setSide(this.root, '');
    this.recording?.paint();
    this.controls?.paint();
    if (shown !== 'chat') {
      this.hooks.closeSearch?.();
      this.hooks.hideChat?.();
    }
    this.paintTabs();
  }

  tabStates() {
    const unread = this.hooks.unread?.(this.chat) ?? 0;
    const waiting = this.isAdmin ? this.lobby.length : 0;
    const shown = this.shownTab;
    const unseen = shown === 'chat' || unread === 0 ? 0 : unread;
    const note = waiting > 0 ? `${waiting} waiting` : '';
    const isRecording = this.recording?.isActive === true;
    const isLive = this.streaming?.isActive === true;
    return {
      chat: {
        badge: unseen > 0 ? `${unseen}` : '',
        note: `${unseen} unread`,
        alert: true,
      },
      people: {
        badge: `${this.people.length}`,
        note,
        alert: waiting > 0,
      },
      record: {
        badge: isRecording ? '●' : '',
        note: 'recording',
        alert: false,
      },
      studio: { badge: isLive ? 'live' : '', note: 'live', alert: false },
    };
  }

  paintTabs() {
    const side = this.side;
    if (!side) return;
    const isSearching = this.hooks.isSearching?.() ?? false;
    side.paint(this.shownTab, this.tabStates(), isSearching);
  }

  openSheet(name) {
    if (!this.phone?.matches || this.mode !== 'call') return;
    const isFirst = this.sheet === '';
    this.sheet = name;
    this.tab = name;
    this.syncSide();
    if (isFirst) this.hooks.pushLayer('callSheet');
    this.side?.focusClose();
  }

  hideSheet() {
    if (!this.sheet) return;
    this.sheet = '';
    this.controls?.focusMore();
    this.syncSide();
  }

  closeSheet() {
    if (!this.sheet) return;
    this.hideSheet();
    this.hooks.popLayer('callSheet');
  }

  releaseWake() {
    this.wakeRequest = null;
    if (this.wakeLock) this.wakeLock.release().catch(() => undefined);
    this.wakeLock = null;
  }

  async updateVisibility() {
    if (document.hidden) this.talkStep('blur');
    if (!this.inCall) return;
    if (pausesCameraInBackground()) {
      this.media
        ?.setCameraPaused(document.hidden)
        .catch((error) => this.hooks.fail(error));
    }
    if (document.hidden || !(isMobile() || this.phone?.matches)) {
      return void this.releaseWake();
    }
    if (this.wakeRequest || this.wakeLock) return;
    if (!navigator.wakeLock?.request) {
      this.#onNotice('Screen wake lock unavailable in this browser.');
      return;
    }
    const request = navigator.wakeLock.request('screen');
    this.wakeRequest = request;
    try {
      const lock = await request;
      if (request !== this.wakeRequest) {
        await lock.release();
        return;
      }
      this.wakeLock = lock;
      lock.addEventListener('release', () => {
        if (this.wakeLock === lock) this.wakeLock = null;
      });
    } catch {
      if (this.wakeRequest === request) {
        this.#onNotice('Could not keep the screen awake.');
      }
    } finally {
      if (this.wakeRequest === request) this.wakeRequest = null;
    }
  }

  expand() {
    if (this.mode !== 'mini') return;
    this.showCall();
  }

  onMiniClick(event) {
    const button = event.target.closest('[data-action]');
    if (button && event.detail > 0) button.blur();
    if (!button) return void this.expand();
    if (button.dataset.action === 'leave' && this.controls?.askLeave(button)) {
      return;
    }
    this.onAction(button.dataset.action);
  }

  onAction(action, endpoint = '', slot = 'camera') {
    if (action === 'enable-sound') return void this.resumeAudio(true);
    if (action === 'tile-stats') return void this.toggleStats(endpoint);
    if (action === 'pin') return void this.togglePin(endpoint, slot);
    if (action === 'tile-fullscreen') {
      return void this.fullscreen(endpoint, slot);
    }
    if (action === 'admit') return void this.admit(endpoint);
    if (action === 'deny') return void this.deny(endpoint);
    if (action === 'admit-all') return void this.admitAll();
    if (action === 'copy-link') return void this.copyLink();
    if (action === 'handoff') {
      const result = this.confirmHandoff();
      if (result?.catch) result.catch((error) => this.hooks.fail(error));
      return;
    }
    const hostAction = HOST_ACTIONS[action];
    if (hostAction) {
      const result = hostAction(this, endpoint);
      if (result?.catch) result.catch((error) => this.hooks.fail(error));
      return;
    }
    if (action === 'audio-only' && endpoint && this.session) {
      const enabled = !this.session.isAudioOnly(endpoint);
      this.session.setAudioOnly(endpoint, enabled);
      this.renderTiles();
      return;
    }
    const run = ACTIONS[action];
    if (!run) return;
    const result = run(this);
    if (result?.catch) result.catch((error) => this.hooks.fail(error));
  }

  onKey(event) {
    if (event.isComposing) return;
    if (event.target.closest?.('.recordings-preview, dialog')) return;
    if (event.key === 'Escape' && dismissMenu('escape')) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (event.key === 'Escape' && this.closeProgramPanel()) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    const isSearching = this.hooks.isSearching?.() ?? false;
    if (event.key === 'Escape' && this.sheet && !isSearching) {
      event.preventDefault();
      event.stopImmediatePropagation();
      this.closeSheet();
      return;
    }
    if (isInMenu(event.target)) return;
    if (this.mode === 'prejoin' && event.target.closest?.('#panel')) return;
    if (this.mode === 'prejoin') return void this.onPrejoinKey(event);
    if (this.mode !== 'call' && this.mode !== 'mini') return;
    this.onCallKey(event);
  }

  onKeyUp(event) {
    const isSpace = event.code === 'Space' || event.key === ' ';
    if (!isSpace || !this.talk.held) return;
    if (!event.target.closest?.('.recordings-preview')) {
      event.preventDefault();
      event.stopPropagation();
    }
    this.talkStep('up');
  }

  onPrejoinKey(event) {
    const isEsc = event.key === 'Escape';
    const isEnter = event.key === 'Enter' && !event.isComposing;
    if (!isEsc && !isEnter) return;
    if (isEnter && isControl(event.target)) return;
    if (isChatText(event.target, this.hooks.isText)) return;
    if (isEnter && isBeside(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    if (isEsc) this.cancel();
    else this.join();
  }

  onCallKey(event) {
    const typing = this.hooks.isText(event.target);
    if (isTalkKey(event)) return void this.onTalkKey(event, typing);
    const row = shortcutOf(event);
    if (!row || (typing && !row.command)) return;
    const isStage = this.mode === 'call';
    if (!isStage && STAGE_ONLY.includes(row.action)) return;
    event.preventDefault();
    event.stopPropagation();
    this.onAction(row.action);
  }

  onTalkKey(event, typing) {
    if (!this.preferences.pushToTalk || typing || isControl(event.target)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    this.talkStep('down');
  }

  talkStep(kind) {
    const media = this.media;
    if (!media) {
      this.talk = createTalk();
      return;
    }
    const step = stepTalk(this.talk, kind, media.micOn);
    this.talk = step.state;
    if (!step.unmute && !step.mute) return;
    media.resume();
    media.toggleMic().catch((error) => this.hooks.fail(error));
  }

  async join() {
    const session = this.session;
    if (this.mode !== 'prejoin' || this.joining || !session) return;
    const admission = admissionOf(this.preview, this.token);
    if (BLOCKED.includes(admission.action)) return;
    requestCallNotifications();
    this.joining = true;
    this.syncControls();
    const nick = this.readNick();
    try {
      if (this.hooks.ready) await this.hooks.ready();
      if (this.mode !== 'prejoin' || this.session !== session) return;
      const next = admissionOf(this.preview, this.token);
      if (BLOCKED.includes(next.action)) {
        this.joining = false;
        this.syncControls();
        return;
      }
      this.media?.resume();
      const input = { nick };
      if (this.token) input.token = this.token;
      if (session.handoff) input.handoff = session.handoff;
      const result = await session.join(input);
      if (this.session !== session) return;
      const status = result?.status;
      if (status === 'lobby') {
        this.showLobby();
      } else if (status === 'joined') {
        if (session.phase !== 'joined') return;
        this.showCall(result.state);
        await this.updateServer(true);
      } else {
        this.joining = false;
      }
    } catch (error) {
      if (this.session !== session) return;
      this.joining = false;
      this.showNote(error.message || 'Could not join');
      this.syncControls();
    }
  }

  cancel() {
    const leaving = this.hooks.leave();
    if (leaving?.catch) leaving.catch((error) => this.hooks.fail(error));
  }

  async acceptConfirm(title, action) {
    if (this.confirming) return false;
    const ask = this.hooks.confirm;
    if (!ask) return true;
    this.confirming = true;
    try {
      const answer = await ask(title, action);
      return answer !== false;
    } finally {
      this.confirming = false;
    }
  }

  async isLeaveConfirmed() {
    const isRecording = this.recording?.isActive === true;
    const isLive = this.streaming?.isActive === true;
    if (!isRecording && !isLive) return true;
    return this.acceptConfirm(leaveText(isRecording, isLive), 'leave');
  }

  async confirmHandoff() {
    if (!(await this.isLeaveConfirmed())) return;
    await this.hooks.handoff();
  }

  async leave() {
    if (await this.isLeaveConfirmed()) this.cancel();
  }

  async toggleRecord() {
    const recording = this.recording;
    if (!recording) return null;
    if (recording.isActive) {
      const allowed = await this.acceptConfirm(STOP_RECORDING, 'stop');
      if (!allowed) return null;
    }
    return recording.toggle();
  }

  async endEveryone() {
    if (!(await this.isLeaveConfirmed())) return;
    this.endForAll().catch((error) => this.hooks.fail(error));
  }

  pagehide() {
    this.streaming?.abandon();
  }

  async share() {
    const media = this.media;
    if (!media) return;
    if (media.screenShared) media.stopScreen();
    else await media.openScreen(true);
  }

  async captureLocal() {
    const media = this.media;
    if (!media) return;
    if (media.screenTrack && !media.screenShared) media.stopScreen();
    else await media.openScreen(false);
  }

  startDuration() {
    this.stopDuration();
    this.paintDuration();
    this.durationTimer = setInterval(() => this.paintDuration(), 1000);
  }

  stopDuration() {
    clearInterval(this.durationTimer);
    this.durationTimer = null;
  }

  paintDuration() {
    const started = this.started || Date.now();
    this.surface?.setDuration?.(timeText(Date.now() - started));
  }

  async toggle(kind) {
    const media = this.media;
    if (!media) return;
    if (kind === 'mic') this.talkStep('cancel');
    media.resume();
    if (kind === 'mic') await media.toggleMic();
    else await media.toggleCamera();
  }

  onPhase(phase) {
    if (phase === 'lobby' && this.mode !== 'lobby') this.showLobby();
    if (phase === 'joined' && this.mode === 'lobby') this.showCall();
    if (phase === 'joined' && this.inCall) {
      this.updateServer(true).catch((error) => this.hooks.fail(error));
    }
    const idle = phase === 'idle';
    const open = this.mode !== 'prejoin' && this.mode !== '';
    if (idle && open) this.detach();
  }

  onCallState(state) {
    if (!this.session || state?.call !== this.session.call) return;
    const list = Array.isArray(state.participants) ? state.participants : [];
    const people = [];
    for (const item of list) {
      if (!item.endpoint) continue;
      people.push({
        endpoint: item.endpoint,
        nick: textOf(item.nick),
        peer: textOf(item.peer),
        camera: item.camera === true,
        screen: item.screen === true,
        windowShare: item.windowShare === true,
        mic: item.mic !== false,
        admin: item.admin === true,
        hand: item.hand > 0 ? item.hand : 0,
        recording: item.recording === true,
        live: item.live === true,
        optOut: item.optOut === true,
        stage: item.stage !== false,
        title: titleOf(item.title),
      });
    }
    if (this.inCall) {
      this.announceChanges(people);
    }
    const me = this.session.endpoint;
    const wasBackstage = this.personOf(me)?.stage === false;
    const local = people.find((person) => person.endpoint === me);
    this.people = people;
    this.hands = orderOf(people);
    this.isAdmin = local?.admin === true;
    this.hostPeer = textOf(state.host);
    if (typeof state.started === 'number') this.started = state.started;
    this.policy = textOf(state.policy);
    this.locked = state.locked === true;
    this.joinBackstage = state.joinBackstage === true;
    this.kind = textOf(state.kind);
    this.lobby = Array.isArray(state.lobby) ? state.lobby : [];
    this.spotlight = textOf(state.spotlight);
    const present = new Set(people.map((person) => person.endpoint));
    for (const endpoint of this.remote.keys()) {
      if (present.has(endpoint)) continue;
      const tracks = this.remote.get(endpoint);
      for (const track of Object.values(tracks)) this.unwatchTrack(track);
      this.remote.delete(endpoint);
      this.limiters.delete(endpoint);
      this.quality.delete(endpoint);
      this.stats.delete(endpoint);
      this.statsShown.delete(endpoint);
      this.statsHidden.delete(endpoint);
      if (this.tileMenu?.endpoint === endpoint) this.tileMenu.close(false);
      this.attachAudio(endpoint, null);
      this.attachAudio(endpoint, null, 'screenAudio');
    }
    this.restoreRemote();
    this.levels?.sample();
    for (const endpoint of this.remote.keys()) {
      this.attachScreenAudio(endpoint);
    }
    if (this.inCall) {
      this.renderTiles();
      this.syncControls();
    }
    this.paintPeople();
    this.paintRecording();
    this.paintLive();
    this.paintBackstage();
    this.studio?.paint();
    this.paintKnocks();
    if (local && wasBackstage !== !local.stage) {
      const text = local.stage
        ? 'You are on stage'
        : 'You are backstage, not in the recording or stream';
      this.hooks.notice?.(text, this.status.region);
    }
  }

  paintBackstage() {
    const shown = this.isBackstage(this.session?.endpoint);
    this.surface?.setBackstage?.(shown);
  }

  paintRecording() {
    const recorders = this.people.filter((person) => person.recording);
    const names = recorders.map((person) => userName(person.nick) || 'guest');
    const text = names.length > 0 ? `● ${names.join(', ')} recording` : '';
    if (this.recording?.isActive !== true) {
      this.surface?.setOthersRecording?.(text);
    }
    const me = this.session?.endpoint;
    const makers = this.people.filter(
      (person) => person.recording || person.live,
    );
    const byOthers = makers.some((person) => person.endpoint !== me);
    const isOut = this.isOptedOut();
    this.surface?.setOptOut?.({
      hidden: !byOthers,
      pressed: isOut,
      text: isOut ? 'opted out · undo' : 'opt out',
    });
  }

  paintCounts() {
    this.controls?.paintCounts();
  }

  paintLive() {
    const names = this.people
      .filter((person) => person.live)
      .map((person) => userName(person.nick) || 'guest');
    this.surface?.setLive?.({
      text: names.length > 0 ? '● LIVE' : '',
      title: names.length > 0 ? `${names.join(', ')} is live` : '',
    });
  }

  announceChanges(people) {
    const previous = new Map(
      this.people.map((person) => [person.endpoint, person]),
    );
    const membership = [];
    const lines = [];
    for (const person of people) {
      const { endpoint, hand, recording, admin } = person;
      const nick = userName(person.nick) || 'guest';
      const before = previous.get(endpoint);
      previous.delete(endpoint);
      const local = endpoint === this.session.endpoint;
      if (!before && !local) {
        membership.push({ kind: 'join', nick: person.nick });
      }
      if (hand && !before?.hand) lines.push(`${nick} raised a hand`);
      if (before?.hand && !hand && local) lines.push('Your hand was lowered');
      if (before && local && before.admin !== admin) {
        lines.push(
          admin ? 'You are now a call admin' : 'You are no longer a call admin',
        );
      }
      if (recording !== Boolean(before?.recording)) {
        lines.push(`${nick} ${recording ? 'started' : 'stopped'} recording`);
      }
      if (person.live && !before?.live) lines.push(`${nick} went live`);
    }
    for (const person of previous.values()) {
      if (person.endpoint === this.session.endpoint) continue;
      membership.push({ kind: 'leave', nick: person.nick });
      if (person.recording) {
        const name = userName(person.nick) || 'guest';
        lines.push(`${name} stopped recording`);
      }
    }
    const wasLive = this.people.some((person) => person.live);
    if (wasLive && !people.some((person) => person.live)) {
      lines.push('Live stream ended');
    }
    if (membership.length) {
      let recent = createToast();
      const now = performance.now();
      for (const event of membership) {
        recent = addToast(recent, event, now);
        this.toast = addToast(this.toast, event, now);
      }
      lines.unshift(toastText(recent));
      const count = Math.max(this.people.length, people.length);
      const prefs = this.hooks.notificationPrefs?.() ?? APP_DEFAULTS;
      const hidden = !prefs.callToasts || !showsToast(count);
      this.status.paintToast(toastText(this.toast), hidden);
    }
    if (lines.length) this.status.announce(lines.join('. '));
  }

  restoreRemote() {
    for (const person of this.people) {
      const endpoint = person.endpoint;
      const local = endpoint === this.session.endpoint;
      if (local || this.session.relayFor?.(endpoint)) continue;
      for (const slot of ['mic', 'camera', 'screen', 'screenAudio']) {
        const current = this.remote.get(endpoint)?.[slot];
        if (current?.readyState === 'live') continue;
        const track = this.session.receiver(endpoint, slot)?.track;
        if (track?.readyState !== 'live') continue;
        this.onRemoteTrack({ endpoint, slot, track });
      }
    }
  }

  onRemoteTrack(payload) {
    const endpoint = payload?.endpoint;
    const slot = payload?.slot;
    const direct = ['mic', 'camera', 'screen', 'screenAudio'].includes(slot);
    const relay = slot === 'relayAudio' || slot === 'relayVideo';
    if (!endpoint || (!direct && !relay)) return;
    const track = payload.track ?? null;
    const current = this.remote.get(endpoint) ?? {
      mic: null,
      camera: null,
      screen: null,
      screenAudio: null,
      relayAudio: null,
      relayVideo: null,
    };
    const previous = current[slot];
    if (previous !== track) this.unwatchTrack(previous);
    current[slot] = track;
    this.remote.set(endpoint, current);
    if (track) this.watchTrack(endpoint, slot, track);
    if (slot === 'mic') {
      this.attachAudio(endpoint, trackOf(this, endpoint, slot));
    }
    if (slot === 'relayAudio') this.syncRelayAudios(endpoint);
    if (slot === 'screenAudio' || slot === 'screen') {
      this.attachScreenAudio(endpoint);
    }
    this.renderTiles();
  }

  syncRelayAudios(relay) {
    for (const person of this.people) {
      const { endpoint } = person;
      if (this.session?.relayFor?.(endpoint) === relay) {
        this.attachAudio(endpoint, trackOf(this, endpoint, 'mic'));
      }
    }
  }

  onRelay(endpoint) {
    if (endpoint) {
      this.attachAudio(endpoint, trackOf(this, endpoint, 'mic'));
      this.attachScreenAudio(endpoint);
    }
    this.paintSound();
    this.renderTiles();
  }

  onQuality(quality) {
    const endpoint = quality.endpoint;
    const previous = this.quality.get(endpoint);
    this.quality.set(endpoint, quality);
    const unchanged =
      previous &&
      previous.poor === quality.poor &&
      previous.audioOnly === quality.audioOnly;
    if (!unchanged) this.renderTiles();
  }

  unwatchTrack(track) {
    const listener = this.trackListeners.get(track);
    if (!listener) return;
    for (const name of ['ended', 'mute', 'unmute']) {
      track.removeEventListener(name, listener);
    }
    this.trackListeners.delete(track);
  }

  watchTrack(endpoint, slot, track) {
    if (this.trackListeners.has(track)) return;
    const refresh = () => {
      const current = this.remote.get(endpoint);
      const ended = track.readyState === 'ended';
      if (ended) this.unwatchTrack(track);
      if (ended && current && current[slot] === track) current[slot] = null;
      if (ended && (slot === 'mic' || slot === 'screenAudio')) {
        this.attachAudio(endpoint, trackOf(this, endpoint, slot), slot);
      }
      if (ended && slot === 'relayAudio') this.syncRelayAudios(endpoint);
      this.renderTiles();
    };
    this.trackListeners.set(track, refresh);
    track.addEventListener('ended', refresh);
    track.addEventListener('mute', refresh);
    track.addEventListener('unmute', refresh);
  }

  onMedia() {
    if (!this.media) return;
    this.fillSelects();
    this.volume?.setSink(this.media.speakerId);
    this.syncControls();
    this.paintPreview();
    this.paintStats();
    this.showNote(this.media.note);
    if (this.mode !== 'call' && this.mode !== 'mini') return;
    this.renderTiles();
    this.pushTracks();
    this.updateServer().catch((error) => this.hooks.fail(error));
  }

  readNick() {
    const nick = this.mode === 'prejoin' ? this.surface?.nick : null;
    if (nick === null) return this.hooks.nick();
    if (nick) this.hooks.saveNick(nick);
    return nick || this.hooks.nick();
  }

  pushTracks() {
    const session = this.session;
    const media = this.media;
    if (!session || !media) return;
    if (media.micTrack) media.micTrack.enabled = media.micOn;
    session.setTrack('mic', media.micTrack);
    if (!media.cameraOn) media.stopCamera();
    const camera = media.cameraOn ? media.cameraTrack : null;
    session.setTrack('camera', camera);
    const screen = media.screenShared ? media.screenTrack : null;
    const screenAudio = media.screenShared ? media.screenAudioTrack : null;
    session.setTrack('screen', screen);
    session.setTrack('screenAudio', screenAudio);
  }

  async updateServer(includeTitle = false) {
    const session = this.session;
    const media = this.media;
    if (!session || !media) return;
    const live = session.phase === 'joined' || session.phase === 'reconnecting';
    if (!live) return;
    const mic = media.micOn;
    const camera = media.cameraOn && !media.cameraPaused;
    const screen = media.screenShared && Boolean(media.screenTrack);
    const flags = {
      mic,
      camera,
      screen,
      windowShare: screen && media.windowShare,
    };
    if (includeTitle) flags.title = this.preferences.title;
    if (this.recording?.isActive) flags.recording = true;
    if (this.streaming?.isFlagged) flags.live = true;
    await this.hooks.update(flags);
  }

  ensureHost() {
    if (this.host) return;
    const host = createStageView();
    this.hooks.before(host);
    host.addEventListener('click', this.#onClick);
    host.addEventListener(
      'click',
      (event) => {
        this.tileMenu?.press.suppress(event);
      },
      true,
    );
    host.addEventListener('xxii-call-tile-menu', ({ detail }) => {
      const { tile, x, y } = detail;
      this.tileMenu?.press.abort();
      this.tileMenu?.open(tile, { x, y });
    });
    host.addEventListener('xxii-call-tile-pin', ({ detail }) =>
      this.togglePin(detail.endpoint, detail.slot),
    );
    host.addEventListener('change', (event) => {
      if (!event.target.closest('#chat-view')) this.onDevice(event);
    });
    host.addEventListener('xxii-prejoin-device', ({ detail }) => {
      this.onPrejoinDevice(detail);
    });
    this.host = host;
  }

  onClick(event) {
    const sound = event.target.closest('[data-action="enable-sound"]');
    if (this.soundBlocked && !sound) this.resumeAudio();
    if (event.target.closest('#chat-view')) return;
    const tab = event.target.closest('[data-tab]');
    if (tab) return void this.selectTab(tab.dataset.tab);
    const streamAction = event.target.closest('[data-stream-action]');
    if (streamAction) {
      this.streaming?.action(streamAction);
      return;
    }
    const studioAction = event.target.closest('[data-studio-action]');
    if (studioAction) {
      this.studio?.action(studioAction).catch(this.hooks.fail);
      return;
    }
    const button = event.target.closest('[data-action]');
    if (!button) return;
    if (button.dataset.action === 'tile-menu') {
      const tile = button.closest('.call-tile');
      this.tileMenu?.toggle(tile, button);
      return;
    }
    if (button.dataset.action === 'roster-menu') {
      const endpoint = button.closest('[data-endpoint]')?.dataset.endpoint;
      this.tileMenu?.toggleRoster(endpoint, button);
      return;
    }
    if (this.controls?.handle(button)) return;
    if (event.detail > 0) button.blur();
    const endpoint = button.closest('[data-endpoint]')?.dataset.endpoint;
    const slot = button.closest('[data-slot]')?.dataset.slot ?? 'camera';
    this.onAction(button.dataset.action, endpoint, slot);
  }

  viewOf(mode, title) {
    if (mode === 'prejoin') return createPrejoin(title, this.hooks.hasNick());
    if (mode === 'lobby') return createLobby();
    const sharing = createSharing();
    this.controls?.attachSharing(sharing);
    return createCallScreen(title, sharing, this.controls.create());
  }

  onDevice(event) {
    const select = event.target;
    const { record, pin, volume, studio, stream } = select.dataset;
    if (stream) return void this.streaming?.change(select);
    if (studio || select.closest('[data-studio-section="editor"]')) {
      this.studio?.change(select).catch((error) => this.hooks.fail(error));
      return;
    }
    if (record || pin || volume) return void this.recording?.change(select);
    if (select.id === 'call-policy') this.command('policy', '', select.value);
  }

  onPrejoinDevice({ kind, id }) {
    const media = this.media;
    if (!media) return;
    if (kind === 'camera') media.setCamera(id);
    if (kind === 'mic') media.setMic(id);
    if (kind === 'speaker') media.setSpeaker(id);
  }

  fillSelects() {
    if (!this.media || this.mode !== 'prejoin') return;
    this.surface?.fillDevices?.(this.media);
  }

  syncControls() {
    this.recording?.paint();
    this.paintSound();
    this.controls?.paint();
    this.paintCapture();
    const media = this.media;
    if (media && this.mode === 'prejoin') {
      this.surface?.setDevices?.(media);
      this.surface?.paintToggles?.(media);
      const admission = admissionOf(this.preview, this.token);
      const blocked = BLOCKED.includes(admission.action);
      const asking = admission.action === 'lobby';
      this.surface?.setJoin?.({
        disabled: this.joining || blocked,
        label: asking ? 'ask to join' : 'join',
      });
    }
    if (media) {
      this.mini?.paintToggles?.(media);
      this.pip?.root?.paintToggles?.(media, this.isHandRaised());
    }
    this.paintNote();
  }

  paintCapture() {
    const media = this.media;
    if (!media) return;
    this.side?.record?.paintLocalCapture(media);
  }

  paintLevel(level) {
    this.surface?.setLevel?.(level);
  }

  paintPreview() {
    if (!this.media || this.mode !== 'prejoin') return;
    const track = this.media.cameraOn ? this.media.cameraTrack : null;
    const live = track && track.readyState === 'live' ? track : null;
    const nick = userName(this.hooks.nick()) || 'you';
    const color = colorOf(this.session?.endpoint);
    this.surface?.paintPreview?.({ track: live, name: nick, color });
  }

  showNote(text) {
    this.mediaNote = textOf(text);
    this.paintNote();
  }

  paintNote() {
    const admission = admissionOf(this.preview, this.token);
    const reason = this.mode === 'prejoin' ? admission.reason : '';
    const unavailable = this.media && !this.media.canScreen;
    const message = unavailable ? 'Screen capture is unavailable.' : '';
    const notices = this.qualityNotices.slice();
    const strong = this.preferences.noise === 'strong';
    const supported = navigator.mediaDevices?.getSupportedConstraints?.();
    if (strong && !supported?.voiceIsolation) {
      notices.push('Strong noise suppression unavailable. Using standard.');
    }
    const parts = [reason, this.mediaNote, message].concat(notices);
    const value = parts.filter(Boolean).join(' ');
    this.surface?.setNote?.(value);
  }

  applyPreview(preview) {
    this.preview = preview ?? null;
    const kind = preview?.kind;
    if (typeof kind === 'string') this.kind = kind;
    this.syncControls();
    if (this.mode !== 'prejoin') return;
    const chat = typeof preview?.chat === 'string' ? preview.chat : '';
    if (chat) this.surface.title = this.hooks.titleOf(chat);
  }

  async admit(endpoint) {
    const call = this.session?.call;
    if (!call || !endpoint || !this.isAdmin) return;
    await this.hooks.admit(call, endpoint);
  }

  async deny(endpoint) {
    const call = this.session?.call;
    if (!call || !endpoint || !this.isAdmin) return;
    await this.hooks.deny(call, endpoint);
  }

  async admitAll() {
    const call = this.session?.call;
    if (!call || !this.isAdmin) return;
    const endpoints = this.lobby.map((item) => item.endpoint);
    for (const endpoint of endpoints) await this.hooks.admit(call, endpoint);
  }

  copyLink() {
    const call = this.session?.call;
    if (!call || !this.isAdmin || this.kind === 'direct') return;
    const copying = this.hooks.copyLink(call);
    if (copying?.catch) copying.catch((error) => this.hooks.fail(error));
  }

  async command(action, target = '', value) {
    const call = this.session?.call;
    if (!call || !this.isAdmin) return;
    const args = { call, action };
    if (target !== '') args.target = target;
    if (value !== undefined) args.value = value;
    try {
      await this.hooks.host(args);
    } catch (error) {
      this.hooks.fail(error);
    }
  }

  async endForAll() {
    const call = this.session?.call;
    if (!call || !this.isAdmin) return;
    try {
      await this.hooks.end(call);
    } catch (error) {
      this.hooks.fail(error);
    }
  }

  isHandRaised() {
    const endpoint = this.session?.endpoint;
    return this.personOf(endpoint)?.hand > 0;
  }

  async setHand(value) {
    if (!this.session) return;
    await this.hooks.update({ hand: value });
  }

  toggleHand() {
    return this.setHand(!this.isHandRaised());
  }

  isOptedOut() {
    const endpoint = this.session?.endpoint;
    return this.personOf(endpoint)?.optOut === true;
  }

  async setOptOut(value) {
    if (!this.session) return;
    await this.hooks.update({ optOut: value });
  }

  toggleOptOut() {
    return this.setOptOut(!this.isOptedOut());
  }

  applyPreferences(settings) {
    if (!settings.pushToTalk) this.talkStep('up');
    const changedTitle = settings.title !== this.preferences.title;
    this.preferences = settings;
    if (changedTitle && this.session?.phase === 'joined') {
      this.hooks.update({ title: settings.title }).catch(this.hooks.fail);
    }
    this.lowerState = createAutoLower();
    this.media
      ?.setNoise(settings.noise)
      .catch((error) => this.hooks.fail(error));
    this.media
      ?.setMirror(settings.mirror)
      .catch((error) => this.hooks.fail(error));
    this.recording?.applyDefaults(settings);
    this.syncControls();
    this.paintPreview();
    this.paintNote();
    this.renderTiles();
  }

  checkAutoLower() {
    const endpoint = this.session?.endpoint;
    if (!endpoint) return;
    const entry = this.levels?.state.participants.get(endpoint);
    const speaking = entry?.speaking === true;
    const raised = this.isHandRaised();
    const input = { enabled: this.preferences.autoLower, raised, speaking };
    const step = stepAutoLower(this.lowerState, input, performance.now());
    this.lowerState = step.state;
    if (!step.lower) return;
    this.setHand(false).catch((error) => this.hooks.fail(error));
  }

  react(emoji) {
    const session = this.session;
    if (!session || !isReaction(emoji)) return false;
    if (!takeReaction(this.sendLimiter, performance.now())) return false;
    this.showReaction(session.endpoint, emoji);
    const message = { type: 'reaction', emoji };
    for (const person of this.people) {
      if (person.endpoint !== session.endpoint) {
        session.send(person.endpoint, message);
      }
    }
    return true;
  }

  onPeerMessage(payload) {
    const endpoint = payload?.endpoint;
    const message = payload?.message;
    if (message?.type !== 'reaction' || !isReaction(message.emoji)) return;
    if (!this.personOf(endpoint)) return;
    let limiter = this.limiters.get(endpoint);
    if (!limiter) {
      limiter = createLimiter();
      this.limiters.set(endpoint, limiter);
    }
    if (!takeReaction(limiter, performance.now())) return;
    this.showReaction(endpoint, message.emoji);
  }

  showReaction(endpoint, emoji) {
    if (this.mode === 'mini') {
      const root = this.pip ? this.pip.root : this.mini;
      if (!root?.endpoint) return;
      const own = root.endpoint === endpoint;
      const text = own ? emoji : `${emoji} ${this.nameOf(endpoint)}`;
      root.showReaction(text);
      return;
    }
    this.surface?.showReaction?.(endpoint, emoji);
  }

  async acceptUnmute() {
    this.prompt = '';
    this.paintPrompt();
    const media = this.media;
    if (!media || media.micOn) return;
    await media.toggleMic();
  }

  async onRequest(data) {
    const mine = this.session?.endpoint;
    if (!data || !mine || data.endpoint !== mine) return;
    const nick = this.nickOf(data.by);
    if (data.action === 'unmute') {
      this.prompt = `${nick} asks you to unmute`;
      this.status.announce(this.prompt);
      this.paintPrompt();
      return;
    }
    const text = REMOTE_REQUEST[data.action];
    if (!text) return;
    if (data.action === 'mute') await this.forceMute();
    if (data.action === 'stopCamera') await this.forceStopCamera();
    if (data.action === 'stopScreen') this.forceStopScreen();
    this.prompt = '';
    this.paintPrompt();
    this.hooks.notice?.(text(nick), this.status.region);
  }

  onRemoved(data) {
    const nick = this.nickOf(data?.by);
    this.hooks.notice?.(`removed by ${nick}`, this.status.region);
  }

  async forceMute() {
    const media = this.media;
    if (!media?.micOn) return;
    await media.toggleMic();
  }

  async forceStopCamera() {
    const media = this.media;
    if (!media?.cameraOn) return;
    await media.toggleCamera();
  }

  forceStopScreen() {
    const media = this.media;
    const sharing = Boolean(media?.screenTrack || media?.screenShared);
    if (!sharing) return;
    media.stopScreen();
  }

  get announcements() {
    return this.status?.region ?? null;
  }

  get people() {
    return this.#people;
  }

  set people(people) {
    this.#people = people;
    this.#byEndpoint = new Map(
      people.toReversed().map((person) => [person.endpoint, person]),
    );
  }

  personOf(endpoint) {
    return this.#byEndpoint.get(endpoint) ?? null;
  }

  isBackstage(endpoint) {
    return this.personOf(endpoint)?.stage === false;
  }

  backstageSuffix(endpoint) {
    return this.isBackstage(endpoint) ? ' · backstage' : '';
  }

  nickOf(peer) {
    if (typeof peer !== 'string' || peer === '') return 'someone';
    for (const person of this.people) {
      if (person.peer === peer && person.nick !== '') {
        return userName(person.nick);
      }
    }
    return peer;
  }

  paintPrompt() {
    this.surface?.setPrompt?.(this.prompt);
  }

  paintPeople() {
    const people = this.side?.people;
    if (!people) return;
    this.paintTabs();
    people.paint({
      people: this.people,
      hands: this.hands,
      isAdmin: this.isAdmin,
      locked: this.locked,
      policy: this.policy,
      lobby: this.lobby,
      showCopy: this.isAdmin && this.kind !== 'direct',
      optedOut: this.isOptedOut(),
      joinBackstage: this.joinBackstage,
    });
  }

  ensureKnocks() {
    if (this.knocks) return;
    const root = createKnocks();
    root.addEventListener('xxii-call-action', ({ detail }) => {
      this.onAction(detail.action, detail.endpoint);
    });
    document.body.append(root);
    this.knocks = root;
  }

  paintKnocks() {
    if (!this.isAdmin) {
      this.knocks?.paint([]);
      return;
    }
    this.ensureKnocks();
    this.knocks.paint(this.lobby);
  }

  renderTiles() {
    if (this.mode !== 'call' && this.mode !== 'mini') return;
    if (this.mode === 'mini') {
      this.paintMini();
      this.updateViewHints();
      return;
    }
    const view = this.surface;
    if (!view?.retainCameras) return;
    const endpoints = this.tileList();
    const kept = view.retainCameras(new Set(endpoints));
    for (const endpoint of endpoints) {
      this.paintTile(view, endpoint, kept.get(endpoint));
    }
    this.paintScreens(view, endpoints);
    this.paintStats();
    this.applyLayout();
    this.paintSpeaking();
    this.paintMini();
    this.updateViewHints();
  }

  stopLayout() {
    this.surface?.unwatchSize?.();
    clearInterval(this.resizeTimer);
    this.resizeTimer = null;
  }

  observeLayout() {
    const view = this.surface;
    if (!view?.watchSize) return;
    const resize = () => {
      this.applyLayout();
      this.updateViewHints();
    };
    if (view.watchSize(resize)) return;
    this.#onNotice(
      'Stage resize detection is unavailable; checking each second.',
    );
    this.resizeTimer = setInterval(resize, 1000);
  }

  setLayout(layout) {
    if (!CALL_LAYOUTS.includes(layout)) return;
    this.layout = layout;
    this.renderTiles();
  }

  setCameraPicture(name, value) {
    this.cameraPicture = cameraPictureOf({
      ...this.cameraPicture,
      [name]: value,
    });
    this.setLayout('picture');
  }

  setStrip(strip) {
    if (!STRIP_POSITIONS.includes(strip)) return;
    this.strip = strip;
    this.renderTiles();
  }

  nextLayout() {
    const index = (CALL_LAYOUTS.indexOf(this.layout) + 1) % CALL_LAYOUTS.length;
    this.setLayout(CALL_LAYOUTS[index]);
  }

  toggleView(option) {
    if (option !== 'hideSelf' && option !== 'hideNoVideo') return;
    this[option] = !this[option];
    this.renderTiles();
  }

  togglePin(endpoint, slot = 'camera') {
    const id = tileId(endpoint, slot);
    this.pin = this.pin === id ? '' : id;
    if (this.pin) this.layout = 'spotlight';
    this.renderTiles();
  }

  async fullscreen(endpoint = '', slot = 'camera') {
    const notice = (text) => this.#onNotice(text);
    await this.surface?.enterFullscreen?.(endpoint, slot, notice);
  }

  applyLayout() {
    const view = this.surface;
    if (!view?.box) return;
    const people = this.tileList().map((endpoint) => {
      const screen = Boolean(this.screenTrack(endpoint));
      const local = endpoint === this.session?.endpoint;
      const person = local ? this.media : this.personOf(endpoint);
      const tile = screen && view.tile(endpoint, 'screen');
      const screenAspect = tile?.videoAspect ?? 0;
      const windowAspect = person?.windowShare ? screenAspect : 0;
      const video = Boolean(this.videoTrack(endpoint));
      return { endpoint, video, screen, screenAspect, windowAspect };
    });
    const ids = new Set();
    for (const person of people) {
      ids.add(tileId(person.endpoint));
      if (person.screen) ids.add(tileId(person.endpoint, 'screen'));
    }
    if (this.pin && !ids.has(this.pin)) this.pin = '';
    const hint = this.spotlight;
    const spotlight = ids.has(hint) ? hint : tileId(hint);
    const result = callLayout(people, {
      ...view.box(0),
      inset: 8,
      mobile: this.phone?.matches,
      self: this.session?.endpoint,
      layout: this.layout,
      cameraPicture: this.cameraPicture,
      strip: this.strip,
      pin: this.pin,
      spotlight,
      speaker: this.levels?.state.speaker,
      hideSelf: this.hideSelf,
      hideNoVideo: this.hideNoVideo,
    });
    view.place(result, this.pin);
  }

  levelOf(endpoint) {
    const participant = this.levels?.state.participants.get(endpoint);
    return {
      speaking: participant?.speaking === true,
      level: participant?.level ?? 0,
    };
  }

  paintSpeaking() {
    const levelOf = (endpoint) => this.levelOf(endpoint);
    this.surface?.paintSpeaking?.(levelOf);
    for (const root of this.miniRoots()) {
      if (!root.endpoint) continue;
      const { speaking, level } = this.levelOf(root.endpoint);
      root.setSpeaking(speaking, level);
    }
  }

  updateViewHints() {
    const self = this.session?.endpoint;
    if (this.mode === 'mini') {
      const root = this.pip ? this.pip.root : this.mini;
      const remote = root?.endpoint && root.endpoint !== self ? [root] : [];
      this.viewHints?.update(remote);
      return;
    }
    this.viewHints?.update(this.surface?.remoteTiles?.(self) ?? []);
  }

  paintTile(view, endpoint, found) {
    const local = endpoint === this.session?.endpoint;
    let tile = found;
    if (!tile) {
      tile = createTile(endpoint, local);
      view.addTile(tile);
    }
    const name = this.nameOf(endpoint);
    const color = colorOf(endpoint);
    const mic = local ? this.media?.micOn : this.personOf(endpoint)?.mic;
    const paused = local && this.media?.cameraOn && this.media?.cameraPaused;
    const status = paused ? ' · camera paused' : '';
    const via = this.relaySuffix(endpoint);
    const tags = status + this.backstageSuffix(endpoint) + via;
    const poor =
      !local &&
      this.quality.get(endpoint)?.poor === true &&
      !this.session?.isAudioOnly(endpoint);
    const line = `${name} · mic ${mic ? 'on' : 'off'}${tags}`;
    const track = this.videoTrack(endpoint);
    const order = this.hands.get(endpoint);
    tile.paintCamera({ track, name, color, line, local, poor, order });
  }

  peerOf(endpoint) {
    return this.personOf(endpoint)?.peer || peerOf(endpoint);
  }

  statsVisible(endpoint) {
    if (this.statsAll) return !this.statsHidden.has(endpoint);
    return this.statsShown.has(endpoint);
  }

  toggleStats(endpoint = '') {
    if (endpoint) {
      if (this.statsVisible(endpoint)) {
        this.statsShown.delete(endpoint);
        this.statsHidden.add(endpoint);
      } else {
        this.statsShown.add(endpoint);
        this.statsHidden.delete(endpoint);
      }
    } else {
      this.statsAll = !this.statsAll;
      this.statsShown.clear();
      this.statsHidden.clear();
    }
    this.paintStats();
  }

  statsOf(local, sample) {
    if (!local) return statsText(sample);
    const mirror = `mirror: ${this.media?.mirrorState || 'off'}`;
    const pair = this.session?.forwarding;
    if (!pair) return mirror;
    const from = this.nameOf(pair.from);
    const to = this.nameOf(pair.to);
    return `${mirror}
relaying for ${from} and ${to}`;
  }

  paintStats(only = '') {
    this.surface?.paintStats?.((tile) => {
      const endpoint = tile.endpoint;
      if (only && endpoint !== only) return null;
      const local = endpoint === this.session?.endpoint;
      return {
        shown: this.statsVisible(endpoint),
        text: this.statsOf(local, this.stats.get(endpoint)),
        local,
        count: this.stats.get(endpoint)?.bars ?? 0,
      };
    });
    this.controls?.setStatsPressed(this.statsAll);
  }

  screenTrack(endpoint) {
    if (endpoint === this.session?.endpoint) {
      return liveOf(this.media?.screenTrack);
    }
    if (!this.personOf(endpoint)?.screen) return null;
    return liveOf(trackOf(this, endpoint, 'screen'));
  }

  paintScreens(view, endpoints) {
    const live = endpoints.filter((endpoint) => this.screenTrack(endpoint));
    const kept = view.retainScreens(new Set(live));
    for (const endpoint of live) {
      const track = this.screenTrack(endpoint);
      let tile = kept.get(endpoint);
      if (!tile) {
        tile = createTile(endpoint, false, 'screen');
        tile.addEventListener(
          'resize',
          () => {
            if (this.layout !== 'picture') return;
            this.applyLayout();
            this.updateViewHints();
          },
          true,
        );
        view.addTile(tile);
      }
      const local = endpoint === this.session?.endpoint;
      const localOnly = local && !this.media.screenShared;
      const label = localOnly ? 'captured, not shared' : 'screen';
      const backstage = this.backstageSuffix(endpoint);
      const via = this.relaySuffix(endpoint);
      const text = `${this.nameOf(endpoint)} · ${label}${backstage}${via}`;
      tile.paintScreen(track, text);
    }
  }

  miniRoots() {
    const roots = [];
    if (this.mini) roots.push(this.mini);
    if (this.pip) roots.push(this.pip.root);
    return roots;
  }

  paintMini() {
    const roots = this.miniRoots();
    if (!this.session || roots.length === 0) return;
    const endpoint = this.featured();
    const local = endpoint === this.session.endpoint;
    const name = this.nameOf(endpoint);
    const color = colorOf(endpoint);
    const tags = this.backstageSuffix(endpoint) + this.relaySuffix(endpoint);
    const { speaking, level } = this.levelOf(endpoint);
    for (const root of roots) {
      root.paint({
        endpoint,
        local,
        track: this.videoTrack(endpoint),
        name,
        color,
        label: name + tags,
        speaking,
        level,
      });
    }
  }

  async openPip() {
    if (this.pip || !this.session) return;
    const api = globalThis.documentPictureInPicture;
    if (!pipSupported()) return void this.hooks.notice?.(PIP_MISSING);
    const popup = await api.requestWindow(PIP_SIZE);
    if (!this.session || this.pip) return void popup.close();
    const root = createPip(popup.document);
    copyStyles(popup.document);
    popup.document.body.append(root);
    this.controls?.attachPip(popup.document);
    root.addEventListener('click', this.#onClick);
    popup.document.addEventListener('keydown', this.#onKey, true);
    popup.document.addEventListener('keyup', this.#onKeyUp, true);
    popup.addEventListener('blur', this.#onBlur);
    popup.addEventListener('pagehide', this.#onPipClose);
    this.pip = { window: popup, root };
    if (this.mode === 'call') this.collapse();
    this.mini?.conceal(true);
    this.syncControls();
    this.paintMini();
    this.updateViewHints();
  }

  closePip(expand) {
    const pip = this.pip;
    if (!pip) return;
    this.pip = null;
    this.talkStep('blur');
    this.controls?.detachPip();
    const popup = pip.window;
    popup.removeEventListener('pagehide', this.#onPipClose);
    popup.removeEventListener('blur', this.#onBlur);
    popup.document.removeEventListener('keydown', this.#onKey, true);
    popup.document.removeEventListener('keyup', this.#onKeyUp, true);
    pip.root.removeEventListener('click', this.#onClick);
    popup.close();
    this.mini?.conceal(false);
    if (expand) return void this.expand();
    this.updateViewHints();
  }

  tileList() {
    const endpoints = [];
    const seen = new Set();
    const add = (endpoint) => {
      if (!endpoint || seen.has(endpoint)) return;
      seen.add(endpoint);
      endpoints.push(endpoint);
    };
    for (const person of this.people) add(person.endpoint);
    add(this.session?.endpoint);
    return endpoints;
  }

  featured() {
    const speaker = this.levels?.state.speaker;
    const endpoints = this.tileList();
    if (speaker && endpoints.includes(speaker)) return speaker;
    for (const endpoint of endpoints) {
      if (endpoint === this.session?.endpoint) continue;
      if (this.videoTrack(endpoint)) return endpoint;
    }
    return this.session?.endpoint ?? '';
  }

  videoTrack(endpoint) {
    if (endpoint === this.session?.endpoint) {
      const track = this.media?.cameraTrack;
      const live = track && track.readyState === 'live' && this.media.cameraOn;
      return live ? track : null;
    }
    if (this.session?.isAudioOnly(endpoint)) return null;
    const person = this.personOf(endpoint);
    if (person && person.camera !== true) return null;
    return shownOf(trackOf(this, endpoint, 'camera'));
  }

  nameOf(endpoint) {
    if (endpoint === this.session?.endpoint) {
      return userName(this.hooks.nick()) || 'you';
    }
    return userName(this.personOf(endpoint)?.nick) || 'guest';
  }

  relaySuffix(endpoint) {
    const relay = this.session?.relayFor?.(endpoint);
    return relay ? ` · via ${this.nameOf(relay)}` : '';
  }

  attachScreenAudio(endpoint) {
    const screen = this.screenTrack(endpoint);
    const audio = screen ? trackOf(this, endpoint, 'screenAudio') : null;
    this.attachAudio(endpoint, audio, 'screenAudio');
  }

  dropAudio(audio) {
    this.volume?.detach(audio);
    audio.srcObject = null;
    audio.remove();
  }

  attachAudio(endpoint, track, slot = 'mic') {
    const key = slot === 'mic' ? endpoint : `${endpoint}:${slot}`;
    let current = this.audios.get(key) ?? null;
    if (!liveOf(track)) {
      if (current) this.dropAudio(current);
      this.audios.delete(key);
      return;
    }
    const before = current?.srcObject?.getAudioTracks?.()[0];
    if (current && before !== track) {
      this.dropAudio(current);
      current = null;
    }
    const audio = current ?? document.createElement('audio');
    audio.autoplay = true;
    if (!current) audio.srcObject = streamOf(track);
    this.audios.set(key, audio);
    audio.dataset.slot = slot;
    audio.dataset.endpoint = endpoint;
    this.parkAudios();
    this.media?.applySink(audio);
    this.volume?.attach(audio, this.peerOf(endpoint));
    this.playAudio(key, audio);
  }

  playAudio(key, audio) {
    audio.play().catch((error) => {
      const canceled = error?.name === 'AbortError';
      if (canceled || this.audios.get(key) !== audio) return;
      this.soundBlocked = true;
      if (error?.name === 'NotAllowedError') {
        this.session?.blockRelaySound?.();
      }
      this.paintSound();
    });
  }

  paintSound() {
    const blocked = this.soundBlocked || this.session?.relaySoundBlocked;
    this.controls?.setSoundBlocked(blocked);
    this.mini?.setSoundBlocked(blocked);
    this.pip?.root?.setSoundBlocked(blocked);
  }

  resumeAudio(enableRelay = false) {
    this.volume?.resume();
    this.soundBlocked = false;
    if (enableRelay) this.session?.enableRelaySound?.();
    this.paintSound();
    for (const entry of this.audios) this.playAudio(entry[0], entry[1]);
  }

  parkAudios() {
    if (!this.host) return;
    for (const audio of this.audios.values()) this.host.append(audio);
  }

  stopAudios() {
    for (const audio of this.audios.values()) this.dropAudio(audio);
    this.audios.clear();
  }
}

export { CallStage, RingAlert };
