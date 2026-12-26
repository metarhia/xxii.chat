import { fill } from './locale-view.js';
import {
  mountCallFields,
  callFieldChange,
  syncFields,
} from './settings-call-fields.js';
import { emit } from './view.js';

const markup = `
<h3 class="settings-group" data-t="settings.recordings.defaults.group"></h3>
<div class="settings-rows" data-group="recording"></div>
<p class="settings-note" data-t="settings.recordings.optout"></p>
<h3 class="settings-group" data-t="settings.recordings.library.group"></h3>
<div class="row">
  <span class="row-text">
    <span class="row-label" data-t="settings.recordings.saved"></span>
    <span class="row-note" data-t="settings.recordings.saved.note"></span>
  </span>
  <button id="open-recordings" class="link-btn" type="button"
    data-t="settings.recordings.open">
  </button>
</div>
`;

class SettingsRecordings extends globalThis.HTMLElement {
  #isMounted = false;

  connectedCallback() {
    if (!this.#isMounted) {
      this.innerHTML = markup;
      fill(this);
      mountCallFields(this, ['recording']);
      this.#isMounted = true;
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
    if (target.closest('#open-recordings')) {
      emit(this, 'xxii-recordings-open');
    }
  };

  set callSettings(settings) {
    syncFields(this, settings);
  }
}

globalThis.customElements.define(
  'xxii-settings-recordings',
  SettingsRecordings,
);
