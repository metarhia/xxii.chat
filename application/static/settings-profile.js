import { paintAvatar } from './profile-row.js';
import {
  mountCallFields,
  callFieldChange,
  syncFields,
} from './settings-call-fields.js';
import { emit } from './view.js';

const markup = `
<h3 class="settings-group">YOU</h3>
<div class="row">
  <span
    id="profile-preview"
    class="profile-avatar large"
    aria-hidden="true"
    >?</span
  >
  <span class="row-text">
    <span class="row-label">Profile photo</span>
    <span
      id="profile-photo-status"
      class="row-note"
      role="status"
    ></span>
  </span>
  <span class="row-field profile-photo-actions">
    <input
      id="profile-photo-input"
      type="file"
      accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
      hidden
    />
    <button
      id="profile-photo-choose"
      class="link-btn"
      type="button"
      disabled
    >
      choose photo
    </button>
    <button
      id="profile-photo-remove"
      class="link-btn"
      type="button"
      aria-label="Remove profile photo"
      disabled
      hidden
    >
      remove
    </button>
  </span>
</div>
<label class="row">
  <span class="row-text">
    <span class="row-label">Nick</span>
    <span class="row-note"
      >Others see <b>guest</b> while it is empty</span
    >
  </span>
  <span class="row-field">
    <span class="saved" role="status"></span>
    <input
      id="username-input"
      type="text"
      maxlength="32"
      placeholder="guest"
      autocomplete="off"
    />
  </span>
</label>
<div class="settings-rows" data-group="profile"></div>
<div class="row">
  <span class="row-text">
    <span class="row-label">Peer id</span>
    <span class="row-note"
      >Devices linked to this account share this ID</span
    >
  </span>
  <span class="row-field">
    <code id="peer-id"></code>
    <button id="peer-copy" class="link-btn" type="button">
      copy
    </button>
  </span>
</div>
<div class="row">
  <span class="row-text">
    <span class="row-label">Device ID</span>
    <span class="row-note">Identifies this installation to the node</span>
  </span>
  <span class="row-field">
    <code id="device-id"></code>
    <button id="device-copy" class="link-btn" type="button"
      aria-label="Copy device ID" disabled>copy</button>
  </span>
</div>
`;

const PEER_LENGTH = 8;
const SAVED_MS = 1000;

class SettingsProfile extends globalThis.HTMLElement {
  savePhoto = null;
  #parts = null;
  #connection = null;
  #timers = new Map();
  #photoReady = false;
  #photoBusy = false;

  connectedCallback() {
    if (this.#connection) return;
    if (!this.#parts) {
      this.innerHTML = markup;
      mountCallFields(this, ['profile']);
      const keys = [
        'preview',
        'photo-remove',
        'photo-choose',
        'photo-input',
        'photo-status',
      ];
      this.#parts = Object.fromEntries(
        keys.map((key) => [key, this.querySelector(`#profile-${key}`)]),
      );
      this.#parts.nick = this.querySelector('#username-input');
      this.#parts.peer = this.querySelector('#peer-id');
      this.#parts.device = this.querySelector('#device-id');
      this.#parts.copyDevice = this.querySelector('#device-copy');
    }
    this.#connection = new AbortController();
    const { signal } = this.#connection;
    const { nick, 'photo-input': file } = this.#parts;
    nick.addEventListener('blur', () => this.#saveNick(), { signal });
    nick.addEventListener(
      'keydown',
      ({ key }) => {
        if (key === 'Enter') this.#saveNick();
      },
      { signal },
    );
    file.addEventListener('change', this.#choosePhoto, { signal });
    this.addEventListener('change', this.#change, { signal });
    this.addEventListener('click', this.#click, { signal });
  }

  disconnectedCallback() {
    this.#connection?.abort();
    this.#connection = null;
    for (const [saved, timer] of this.#timers) {
      clearTimeout(timer);
      saved.textContent = '';
    }
    this.#timers.clear();
  }

  #saveNick() {
    emit(this, 'xxii-settings-nick', this.nick);
  }

  #change = ({ target }) => {
    if (target === this.#parts.nick) this.#saveNick();
    else callFieldChange(this, target);
    if (target.type !== 'text') return;
    const saved = target.closest('.row')?.querySelector('.saved');
    if (!saved) return;
    clearTimeout(this.#timers.get(saved));
    saved.textContent = 'saved';
    const timer = setTimeout(() => {
      saved.textContent = '';
      this.#timers.delete(saved);
    }, SAVED_MS);
    this.#timers.set(saved, timer);
  };

  #click = ({ target }) => {
    const id = target.closest('button')?.id;
    if (id === 'peer-copy') emit(this, 'xxii-settings-copy-peer');
    if (id === 'device-copy') emit(this, 'xxii-settings-copy-device');
    if (id === 'profile-photo-choose') this.#parts['photo-input'].click();
    if (id === 'profile-photo-remove') {
      this.#changePhoto(null).then((saved) => {
        if (!saved) return;
        this.#parts['photo-choose'].focus();
      });
    }
  };

  #paintPhotoControls() {
    const disabled = !this.#photoReady || this.#photoBusy;
    this.#parts['photo-choose'].disabled = disabled;
    this.#parts['photo-remove'].disabled = disabled;
  }

  async #changePhoto(file) {
    const { 'photo-status': status } = this.#parts;
    const { signal } = this.#connection;
    if (!this.#photoReady || this.#photoBusy || !this.savePhoto) return false;
    this.#photoBusy = true;
    this.#paintPhotoControls();
    status.textContent = file ? 'Preparing photo…' : 'Removing photo…';
    const done = file ? 'Profile photo saved.' : 'Profile photo removed.';
    try {
      await this.savePhoto(file, signal);
      if (signal.aborted) return false;
      status.textContent = done;
      return true;
    } catch (error) {
      if (!signal.aborted) status.textContent = error.message;
      return false;
    } finally {
      this.#photoBusy = false;
      this.#paintPhotoControls();
      if (signal.aborted) status.textContent = '';
    }
  }

  #choosePhoto = () => {
    const field = this.#parts['photo-input'];
    const file = field.files[0];
    field.value = '';
    if (file) this.#changePhoto(file);
  };

  get nick() {
    return this.#parts.nick.value;
  }

  set nick(value) {
    this.#parts.nick.value = value;
  }

  focusNick() {
    this.#parts.nick.focus();
  }

  set callSettings(settings) {
    syncFields(this, settings);
  }

  paint({
    nick = '',
    photo = '',
    hasPhoto = false,
    peer = '',
    device = '',
    photoReady,
  }) {
    paintAvatar(this.#parts.preview, photo, nick.trim(), peer);
    this.#parts['photo-remove'].hidden = !hasPhoto;
    this.#photoReady = photoReady === true;
    this.#paintPhotoControls();
    this.#parts.peer.textContent = peer.slice(0, PEER_LENGTH);
    this.#parts.device.textContent = device.slice(0, PEER_LENGTH);
    this.#parts.copyDevice.disabled = !device;
  }
}

globalThis.customElements.define('xxii-settings-profile', SettingsProfile);
