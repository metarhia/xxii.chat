import { canRecognize, canSpeak, canTranscribe } from './speech.js';
import { audioLanguageStatus, canDetectAudioLanguage } from './speech.js';
import { enableAudioLanguageDetection } from './speech.js';
import { cloudSpeech, setCloudSpeech } from './speech.js';
import { languageOptions } from './speech-controls.js';
import { createRow, createSwitch } from './settings-rows.js';
import {
  mountCallFields,
  callFieldChange,
  syncFields,
} from './settings-call-fields.js';
import { fillDevice, fillAccess } from './settings-call-fields.js';
import { element, emit, optionOf } from './view.js';

const markup = `
<h3 class="settings-group">AUDIO</h3>
<div class="settings-rows" data-group="audio"></div>
<h3 class="settings-group">VIDEO</h3>
<div class="settings-rows" data-group="video"></div>
<h3 class="settings-group">JOINING</h3>
<div class="settings-rows" data-group="joining"></div>
<h3 class="settings-group">HANDS</h3>
<div class="settings-rows" data-group="hands"></div>
`;

const deviceKinds = {
  mic: 'audioinput',
  camera: 'videoinput',
  speaker: 'audiooutput',
};

class SettingsMedia extends globalThis.HTMLElement {
  #audio = null;
  #languages = new Map();
  #settings = null;
  #download = null;
  #cloud = null;
  #connection = null;

  connectedCallback() {
    if (this.#connection) return;
    if (!this.#audio) this.#mount();
    if (this.#cloud) this.#cloud.checked = cloudSpeech() === 'on';
    this.#connection = new AbortController();
    const { signal } = this.#connection;
    this.addEventListener('change', this.#change, { signal });
    this.addEventListener('click', this.#click, { signal });
    this.addEventListener(
      'focus',
      ({ target }) => {
        if (target.dataset.language) this.#paintLanguages();
      },
      { signal, capture: true },
    );
    globalThis.speechSynthesis?.addEventListener(
      'voiceschanged',
      this.#paintLanguages,
      { signal },
    );
  }

  disconnectedCallback() {
    this.#connection?.abort();
    this.#connection = null;
  }

  #mount() {
    this.innerHTML = markup;
    mountCallFields(this, ['audio', 'video', 'joining', 'hands']);
    this.#audio = this.querySelector('[data-group="audio"]');
    if (canSpeak()) {
      this.#language('speechLanguage', 'read-aloud-language', {
        label: 'Read aloud language',
        fallback: 'Automatic',
      });
    }
    if (canRecognize()) {
      this.#language('dictationLanguage', 'dictation-language', {
        label: 'Speech to text language',
        fallback: canTranscribe() ? 'Automatic' : 'Browser default',
      });
      if (canDetectAudioLanguage()) this.#model();
    }
    if (canSpeak() || canRecognize()) this.#cloudSwitch();
  }

  #cloudSwitch() {
    const control = createSwitch('cloudSpeech', 'device');
    control.id = 'cloud-speech';
    this.#cloud = control;
    const row = createRow(
      'Browser speech service in closed chats',
      'When this device has no speech of its own, the audio or text of ' +
        'closed and direct chats goes to the company that makes the browser',
      control,
    );
    this.#audio.append(row);
  }

  #change = ({ target }) => {
    if (target === this.#cloud) return void setCloudSpeech(target.checked);
    const name = target.dataset.language;
    if (name) emit(this, 'xxii-speech-setting', { name, value: target.value });
    else callFieldChange(this, target);
  };

  #click = ({ target }) => {
    const control = target.closest('button');
    if (control?.matches('.allow-devices')) {
      emit(this, 'xxii-device-allow');
    } else if (control?.matches('.test-speaker')) {
      emit(this, 'xxii-speaker-test');
    } else if (control && control === this.#download) {
      this.#downloadModel();
    }
  };

  #language(key, id, { label, fallback }) {
    const select = element('select');
    select.id = id;
    select.dataset.language = key;
    const row = createRow(label, '', select);
    row.classList.add('speech-language-row');
    this.#audio.append(row);
    this.#languages.set(key, { select, fallback });
  }

  #paintLanguages = () => {
    if (!this.#settings) return;
    for (const [key, { select, fallback }] of this.#languages) {
      const selected = this.#settings[key];
      const options = languageOptions(selected).map(([tag, name]) =>
        optionOf(tag, name),
      );
      select.replaceChildren(optionOf('', fallback), ...options);
      select.value = selected;
    }
  };

  #model() {
    const download = element('button', 'link-btn', 'Download');
    download.type = 'button';
    download.id = 'audio-language-download';
    this.#download = download;
    const row = createRow(
      'Automatic language detection',
      'Download the browser model to detect languages in audio and video',
      download,
    );
    row.hidden = true;
    this.#audio.append(row);
    row.querySelector('.row-note').setAttribute('aria-live', 'polite');
    audioLanguageStatus().then((value) => {
      row.hidden = value !== 'downloadable' && value !== 'downloading';
    });
  }

  async #downloadModel() {
    const download = this.#download;
    const status = download.closest('.row').querySelector('.row-note');
    download.disabled = true;
    status.textContent = 'Downloading the browser model…';
    try {
      await enableAudioLanguageDetection();
      status.textContent = 'Automatic detection is ready for recordings';
      download.textContent = 'Ready';
    } catch {
      status.textContent = 'Could not download the browser model';
      download.disabled = false;
    }
  }

  set settings(value) {
    this.#settings = value;
    this.#paintLanguages();
  }

  set callSettings(settings) {
    syncFields(this, settings);
  }

  get previewControls() {
    return {
      meter: this.querySelector('.settings-meter'),
      video: this.querySelector('.device-preview'),
    };
  }

  paintDevices({ list, saved, isBlocked, canAsk }) {
    for (const select of this.querySelectorAll('[data-device]')) {
      const name = select.dataset.device;
      const available = list.filter((item) => item.kind === deviceKinds[name]);
      select.disabled = false;
      if (name !== 'speaker' && isBlocked) {
        const note = canAsk
          ? 'Allow camera and microphone to see device names'
          : 'Camera and microphone are unavailable';
        fillAccess(select, note);
      } else {
        fillDevice(select, available, saved[name], name);
      }
    }
    for (const button of this.querySelectorAll('.allow-devices')) {
      button.hidden = !canAsk;
    }
  }
}

globalThis.customElements.define('xxii-settings-media', SettingsMedia);
