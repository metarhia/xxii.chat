import { canPickFolder } from './recording-folder.js';
import {
  mountCallFields,
  callFieldChange,
  syncFields,
} from './settings-call-fields.js';
import { emit } from './view.js';

const markup = `
<h3 class="settings-group">DEFAULTS</h3>
<div class="settings-rows" data-group="recording"></div>
<p class="settings-note">
  Opting out of a recording is honored by the recorder's app; a
  modified app could ignore it.
</p>
<h3 class="settings-group">LIBRARY</h3>
<div class="row">
  <span class="row-text">
    <span class="row-label">Saved recordings</span>
    <span class="row-note"
      >Play, rename, export, and delete them</span
    >
  </span>
  <button id="open-recordings" class="link-btn" type="button">
    open recordings library
  </button>
</div>
`;

class SettingsRecordings extends globalThis.HTMLElement {
  #folder = null;
  #target = null;
  #segment = null;

  connectedCallback() {
    if (!this.#folder) {
      this.innerHTML = markup;
      mountCallFields(this, ['recording']);
      this.#folder = this.querySelector('.record-folder');
      this.#target = this.querySelector('[data-setting="recordingTarget"]');
      this.#segment = this.querySelector('[data-setting="recordingSegment"]');
      const unavailable = !canPickFolder();
      this.#folder.hidden = unavailable;
      this.#folder.closest('.row').hidden = unavailable;
      this.#target.closest('.row').hidden = unavailable;
    }
    this.addEventListener('change', this.#change);
    this.addEventListener('click', this.#click);
  }

  disconnectedCallback() {
    this.removeEventListener('change', this.#change);
    this.removeEventListener('click', this.#click);
  }

  #change = ({ target }) => callFieldChange(this, target);

  #click = ({ target }) => {
    if (target.closest('.record-folder')) {
      emit(this, 'xxii-recording-folder');
    } else if (target.closest('#open-recordings')) {
      emit(this, 'xxii-recordings-open');
    }
  };

  get canPickFolder() {
    return !this.#folder.hidden;
  }

  set callSettings(settings) {
    syncFields(this, settings);
    this.#segment.closest('.row, label').hidden =
      this.#folder.hidden || settings.recordingTarget !== 'folder';
  }

  set folderBusy(value) {
    this.#target.disabled = this.#folder.disabled = value;
  }

  set folderName(name) {
    this.#folder.textContent = name ? `folder: ${name}` : 'choose folder';
  }
}

globalThis.customElements.define(
  'xxii-settings-recordings',
  SettingsRecordings,
);
