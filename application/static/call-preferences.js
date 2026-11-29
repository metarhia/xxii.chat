import { SETTINGS_KEY, readSettings } from './call-settings.js';
import { writeSettings, validateSettings } from './call-settings.js';
import { readDevices, writeDevices } from './media.js';
import { folderRecord, pickFolder } from './recording-folder.js';
import { chooseRecordingFolder } from './recording-folder.js';
import { DevicePreview } from './device-preview.js';

const setters = { mic: 'setMic', camera: 'setCamera', speaker: 'setSpeaker' };

const tone = async (speaker) => {
  const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (!Context) throw new Error('Speaker test unavailable in this browser');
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
  constructor(screen, stage, notice) {
    const { profile, media, recordings } = screen.pages;
    this.pages = { profile, media, recordings };
    this.stage = stage;
    this.notice = notice;
    this.settings = readSettings(localStorage);
    this.isPickingFolder = false;
    this.folderRevision = 0;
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
      tone(readDevices(localStorage).speaker).catch((error) =>
        this.notice(error.message),
      );
    });
    recordings.addEventListener('xxii-recording-folder', () => {
      this.selectFolder(pickFolder);
    });
    this.refreshFolder();
    globalThis.navigator.mediaDevices?.addEventListener('devicechange', () => {
      if (screen.offsetWidth) this.refresh();
    });
    window.addEventListener('storage', (event) => {
      if (event.key !== SETTINGS_KEY && event.key !== null) return;
      this.settings = readSettings(localStorage);
      this.paint();
      this.preview.mirror(this.settings.mirror);
      this.stage()?.applyPreferences(this.settings);
    });
    this.paint();
  }

  change({ name, value }) {
    if (name === 'recordingTarget' && value === 'folder') {
      this.paint();
      return void this.selectFolder(chooseRecordingFolder, true);
    }
    this.set(name, value);
  }

  changeDevice({ device, value }) {
    const media = this.stage()?.media;
    if (media) {
      media[setters[device]](value).catch((error) =>
        this.notice(error.message),
      );
    } else {
      writeDevices(localStorage, {
        ...readDevices(localStorage),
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
    this.settings = validateSettings({
      ...readSettings(localStorage),
      [setting]: value,
    });
    if (!writeSettings(localStorage, this.settings)) {
      this.notice('Could not save call settings');
    }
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

  async selectFolder(pick, isTarget = false) {
    const { recordings } = this.pages;
    if (!recordings.canPickFolder || this.isPickingFolder) return;
    this.folderRevision++;
    this.isPickingFolder = true;
    recordings.folderBusy = true;
    try {
      const folder = await pick();
      if (!folder) return;
      recordings.folderName = folder.name;
      if (isTarget) this.set('recordingTarget', 'folder');
    } catch {
      this.notice('Could not remember the recordings folder');
    } finally {
      this.isPickingFolder = false;
      recordings.folderBusy = false;
    }
  }

  async refreshFolder() {
    const { recordings } = this.pages;
    if (!recordings.canPickFolder || this.isPickingFolder) return;
    const revision = ++this.folderRevision;
    try {
      const folder = await folderRecord();
      if (revision !== this.folderRevision) return;
      recordings.folderName = folder?.name ?? '';
    } catch {
      if (revision === this.folderRevision) {
        this.notice('Could not read the recordings folder');
      }
    }
  }

  async refresh() {
    this.refreshFolder();
    const devices = globalThis.navigator.mediaDevices;
    try {
      const list = devices?.enumerateDevices
        ? await devices.enumerateDevices()
        : [];
      const saved = readDevices(localStorage);
      const isBlocked = needsAccess(list);
      const canAsk = isBlocked && canCapture();
      this.hasAccess = canCapture() && !isBlocked;
      this.pages.media.paintDevices({ list, saved, isBlocked, canAsk });
      if (!devices?.enumerateDevices) {
        this.notice('Device selection unavailable in this browser');
      }
    } catch {
      this.notice('Could not list media devices');
    }
    this.syncPreview();
  }
}

export { CallPreferences, tone };
