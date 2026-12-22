import { MediaCapture } from './media.js';
import { membersOf } from './members.js';
import { RecordingSession } from './recording-session.js';
import { CallControls } from './call-controls.js';
import { createCallScreen } from './call-view.js';
import { t } from './locale.js';
import { PHONE } from './view.js';
import './capture-panel.js';

const LAYOUTS = {
  bubble: { people: 'speaker', screen: 'screenSpeaker' },
  camera: { screen: 'off' },
  screen: { screen: 'screen' },
};

const ACTIONS = {
  mic: (capture) => capture.toggleKind('mic'),
  camera: (capture) => capture.toggleKind('camera'),
  share: (capture) => capture.share(),
  record: (capture) => capture.toggle(),
  'record-pause': (capture) => capture.togglePause(),
  'stop-screen': (capture) => capture.media.stopScreen(),
  'screen-motion': (capture) => capture.media.toggleScreenMotion(),
  settings: (capture) => capture.hooks.settings(),
};

const layoutOf = (layout, placement = 'bubble') => ({
  ...LAYOUTS[layout],
  placement,
  names: false,
});

const sourcesOf = (settings) => ({
  camera: settings.recordingCamera,
  mic: settings.recordingMic,
  screen: settings.recordingScreen,
  screenAudio: settings.recordingScreenAudio,
});

const layoutChoice = (camera, screen) => {
  if (camera && screen) return 'bubble';
  if (screen) return 'screen';
  return 'camera';
};

const layoutFrom = (media) => {
  const screen = Boolean(media.screenTrack) || media.screenPending;
  return layoutChoice(media.cameraOn, screen);
};

const savedSources = (media) => ({
  recordingCamera: media.cameraOn,
  recordingMic: media.micOn,
  recordingScreen: Boolean(media.screenTrack) || media.screenPending,
  recordingScreenAudio: Boolean(media.screenAudioTrack),
});

class SoloCapture extends RecordingSession {
  #panel = null;
  #hooks = null;
  #context = null;
  #disposing = null;
  #live = false;

  constructor(panel, context, settings, hooks) {
    super(settings, hooks);
    this.#panel = panel;
    this.#hooks = hooks;
    this.#context = context;
    const preferences = hooks.preferences;
    this.hooks = {
      ...hooks,
      preferences: {
        set: (name, value) => {
          preferences.set(name, value);
          this.#applySetting(name);
        },
      },
    };
    const sources = sourcesOf(settings);
    const layout = layoutChoice(sources.camera, sources.screen);
    this.options = {
      ...this.options,
      placement: 'bubble',
      captureLayout: layout,
      audio: 'all',
      noVideo: 'hide',
      screenAudio: sources.screenAudio,
    };
    const media = new MediaCapture();
    this.media = media;
    this.people = [];
    this.lobby = [];
    this.isAdmin = false;
    this.chat = context.chat;
    this.phone = globalThis.matchMedia(PHONE);
    media.cameraOn = sources.camera;
    media.micOn = sources.mic;
    media.noise = settings.noise;
    media.mirrorOn = settings.mirror;
    media.onChange = () => {
      this.#rememberSources();
      this.paint();
    };
    this.controls = new CallControls(this);
    const bar = this.controls.create();
    bar.setMode('capture');
    panel.mount(createCallScreen(context.chatName, null, bar, 'capture'));
    panel.bind({ click: (event) => this.#click(event) });
    const ready = media.start();
    this.#live = true;
    this.#openChosen(sources);
    this.paint();
    ready.catch((error) => {
      if (!this.isDisposed) hooks.fail(error);
    });
  }

  context() {
    return this.#context;
  }

  get preferences() {
    return this.#hooks.callSettings();
  }

  programOptions() {
    const layout = layoutOf(this.options.captureLayout, this.options.placement);
    return { ...this.options, ...layout };
  }

  get cameraPicture() {
    return this.options;
  }

  setCameraPicture(name, value) {
    this.options = { ...this.options, [name]: value };
    this.paint();
  }

  members() {
    const member = {
      endpoint: this.#hooks.endpoint,
      nick: this.#hooks.nick(),
      media: this.media,
    };
    const members = membersOf(member);
    if (this.options.captureLayout === 'screen') members[0].camera = null;
    return members;
  }

  isHandRaised() {
    return this.lobby.includes('hand');
  }

  isPanelShown(name) {
    return this.people.includes(name);
  }

  paint() {
    if (this.isDisposed) return;
    const { media } = this;
    const panel = this.#panel;
    this.#syncOptions();
    this.paintPanel(panel, true);
    const supported =
      typeof globalThis.navigator?.mediaDevices?.getUserMedia === 'function';
    const unsupported = !supported ? t('recording.capture.unavailable') : '';
    const noScreen = !media.canScreen ? t('recording.capture.noScreen') : '';
    panel.note = media.note || unsupported || noScreen || this.notice;
    this.controls?.paint();
  }

  onAction(action) {
    const run = ACTIONS[action];
    if (!run) return;
    const result = run(this);
    if (result?.catch) result.catch((error) => this.hooks.fail(error));
  }

  async toggleKind(kind) {
    const { media } = this;
    if (kind === 'mic') await media.toggleMic();
    else await media.toggleCamera();
    this.#rememberSources();
  }

  async share() {
    const { media } = this;
    if (media.screenShared) media.stopScreen();
    else await media.openScreen(true);
    this.#rememberSources();
  }

  afterStop(info, meta, isSaved) {
    if (isSaved) this.#hooks.saved(info, meta);
  }

  dispose() {
    if (this.#disposing) return this.#disposing;
    this.#live = false;
    this.controls?.stop();
    this.controls = null;
    const { media } = this;
    const needsTracks = this.isActive;
    const disposed = super.dispose();
    if (!needsTracks) media.stop();
    this.#panel.release();
    this.#disposing = needsTracks
      ? disposed.finally(() => media.stop())
      : disposed;
    return this.#disposing;
  }

  #click(event) {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    if (this.controls?.handle(button)) return;
    if (event.detail > 0) button.blur();
    this.onAction(button.dataset.action);
  }

  #openChosen(sources) {
    const { media } = this;
    if (sources.camera) media.openCamera();
    if (sources.mic) media.openMic();
    if (sources.screen) media.openScreen(true);
  }

  #syncOptions() {
    const { media } = this;
    const captureLayout = layoutFrom(media);
    const screenAudio = Boolean(media.screenAudioTrack);
    const track = media.screenAudioTrack;
    if (track) track.enabled = true;
    const sameLayout = this.options.captureLayout === captureLayout;
    const sameAudio = this.options.screenAudio === screenAudio;
    if (sameLayout && sameAudio) return;
    this.options = { ...this.options, captureLayout, screenAudio };
  }

  #rememberSources() {
    if (!this.#live) return;
    const current = this.preferences;
    const next = savedSources(this.media);
    for (const [name, value] of Object.entries(next)) {
      if (current[name] !== value) this.#hooks.remember(name, value);
    }
  }

  #applySetting(name) {
    const { media } = this;
    if (!media) return;
    const settings = this.preferences;
    if (name === 'noise') {
      media.setNoise(settings.noise).catch((error) => this.#hooks.fail(error));
    }
    if (name === 'mirror') {
      const mirrored = media.setMirror(settings.mirror);
      mirrored.catch((error) => this.#hooks.fail(error));
    }
  }
}

export { SoloCapture, layoutOf };
