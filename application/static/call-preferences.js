import { t } from './locale.js';
import { SETTINGS_KEY, readSettings } from './call-settings.js';
import { writeSettings, validateSettings } from './call-settings.js';
import { DEFAULTS, backendOf } from './call-settings.js';
import { readDevices, writeDevices } from './media.js';
import { DevicePreview } from './device-preview.js';
import { preferences } from './preferences.js';

const setters = { mic: 'setMic', camera: 'setCamera', speaker: 'setSpeaker' };

const tone = async (speaker) => {
  const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (!Context) {
    const error = new Error(t('error.call.speakerTest'));
    error.code = 'error.call.speakerTest';
    throw error;
  }
  const context = new Context();
  let output = null;
  try {
    let destination = context.destination;
    if (speaker && typeof context.setSinkId === 'function') {
      await context.setSinkId(speaker);
    } else if (speaker) {
      output = document.createElement('audio');
      destination = context.createMediaStreamDestination();
      output.srcObject = destination.stream;
      await output.setSinkId(speaker);
      await output.play();
    }
    await context.resume();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    gain.gain.value = 0.08;
    oscillator.connect(gain).connect(destination);
    const ended = new Promise((resolve) => {
      oscillator.onended = resolve;
    });
    oscillator.start();
    oscillator.stop(context.currentTime + 0.4);
    await ended;
  } finally {
    output?.pause();
    await context.close();
  }
};

const needsAccess = (list) => {
  const inputs = list.filter((item) => item.kind !== 'audiooutput');
  return inputs.length > 0 && inputs.every((item) => !item.label);
};

const canCapture = () =>
  typeof globalThis.navigator?.mediaDevices?.getUserMedia === 'function';

const requestAccess = async () => {
  const devices = globalThis.navigator.mediaDevices;
  const attempts = [
    { audio: true, video: true },
    { audio: true },
    { video: true },
  ];
  for (const constraints of attempts) {
    try {
      const stream = await devices.getUserMedia(constraints);
      for (const track of stream.getTracks()) track.stop();
      return true;
    } catch {
      continue;
    }
  }
  return false;
};

class CallPreferences {
  constructor(screen, stage, notice, hub = null) {
    const { profile, media, recordings } = screen.pages;
    this.hub = hub;
    this.pages = { profile, media, recordings };
    this.stage = stage;
    this.notice = notice;
    this.settings = readSettings(preferences);
    this.hasAccess = false;
    this.isPreviewWanted = false;
    this.preview = new DevicePreview({
      ...media.previewControls,
      noise: () => this.settings.noise,
      report: notice,
    });
    this.preview.mirror(this.settings.mirror);
    screen.addEventListener('xxii-call-setting', ({ detail }) => {
      this.change(detail);
    });
    media.addEventListener('xxii-device-change', ({ detail }) => {
      this.changeDevice(detail);
    });
    media.addEventListener('xxii-device-allow', () => this.allow());
    media.addEventListener('xxii-speaker-test', () => {
      tone(readDevices(preferences).speaker).catch((error) =>
        this.notice(error.message),
      );
    });
    globalThis.navigator.mediaDevices?.addEventListener('devicechange', () => {
      if (screen.offsetWidth) this.refresh();
    });
    window.addEventListener('storage', (event) => {
      if (this.isShared) return;
      if (event.key !== SETTINGS_KEY && event.key !== null) return;
      this.settings = readSettings(preferences);
      this.paint();
      this.preview.mirror(this.settings.mirror);
      this.stage()?.applyPreferences(this.settings);
    });
    this.paint();
    this.attach();
  }

  resetIdentity() {
    this.settings = DEFAULTS;
    this.paint();
    this.preview.mirror(this.settings.mirror);
  }

  get isShared() {
    return this.hub?.enabled('call-settings') === true;
  }

  attach() {
    const { hub } = this;
    if (hub === null) return;
    hub.register('call-settings', backendOf(preferences));
    hub.subscribe('call-settings', (view) => this.mirror(view));
  }

  mirror(view) {
    if (!this.isShared) return;
    const next = validateSettings(view);
    if (JSON.stringify(this.settings) === JSON.stringify(next)) return;
    this.settings = next;
    this.paint();
    this.preview.mirror(this.settings.mirror);
    this.stage()?.applyPreferences(this.settings);
  }

  change({ name, value }) {
    this.set(name, value);
  }

  changeDevice({ device, value }) {
    const media = this.stage()?.media;
    if (media) {
      media[setters[device]](value).catch((error) =>
        this.notice(error.message),
      );
    } else {
      writeDevices(preferences, {
        ...readDevices(preferences),
        [device]: value,
      });
      this.preview.restart();
    }
  }

  paint() {
    for (const page of Object.values(this.pages)) {
      page.callSettings = this.settings;
    }
  }

  set(setting, value) {
    const next = validateSettings({ ...this.settings, [setting]: value });
    const fields = { [setting]: next[setting] };
    const saved = this.isShared
      ? this.hub.write('call-settings', { type: 'set', fields })
      : writeSettings(preferences, next);
    if (!saved) {
      this.paint();
      return void this.notice(t('call.prefs.save'));
    }
    this.settings = next;
    this.paint();
    this.preview.mirror(this.settings.mirror);
    if (setting === 'noise') this.preview.restart();
    this.stage()?.applyPreferences(this.settings);
  }

  setPreview(isWanted) {
    if (isWanted && !this.isPreviewWanted) this.hasAccess = false;
    this.isPreviewWanted = isWanted;
    this.syncPreview();
  }

  syncPreview() {
    const isFree = !this.stage()?.media;
    const isLive = this.isPreviewWanted && this.hasAccess && isFree;
    if (isLive) this.preview.start();
    else this.preview.stop();
  }

  async allow() {
    await requestAccess();
    await this.refresh();
  }

  async refresh() {
    const devices = globalThis.navigator.mediaDevices;
    try {
      const list = devices?.enumerateDevices
        ? await devices.enumerateDevices()
        : [];
      const saved = readDevices(preferences);
      const isBlocked = needsAccess(list);
      const canAsk = isBlocked && canCapture();
      this.hasAccess = canCapture() && !isBlocked;
      this.pages.media.paintDevices({ list, saved, isBlocked, canAsk });
      if (!devices?.enumerateDevices) {
        this.notice(t('call.prefs.devices'));
      }
    } catch {
      this.notice(t('call.prefs.list'));
    }
    this.syncPreview();
  }
}

export { CallPreferences, tone };
