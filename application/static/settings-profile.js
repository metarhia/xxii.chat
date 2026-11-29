import { avatarOf } from './avatar.js';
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
    >
      choose photo
    </button>
    <button
      id="profile-photo-remove"
      class="link-btn"
      type="button"
      aria-label="Remove profile photo"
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
      >Each browser profile is its own peer</span
    >
  </span>
  <span class="row-field">
    <code id="peer-id"></code>
    <button id="peer-copy" class="link-btn" type="button">
      copy
    </button>
  </span>
</div>
`;

const PEER_LENGTH = 8;
const SAVED_MS = 1000;

class SettingsProfile extends globalThis.HTMLElement {
  #parts = null;
  #connection = null;
  #timers = new Map();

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
    file.addEventListener('change', () => this.#choosePhoto(signal), {
      signal,
    });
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
    if (id === 'profile-photo-choose') this.#parts['photo-input'].click();
    if (id === 'profile-photo-remove') {
      if (this.#savePhoto('', 'Profile photo removed.')) {
        this.#parts['photo-choose'].focus();
      }
    }
  };

  #savePhoto(photo, message) {
    const saved = emit(this, 'xxii-settings-avatar', photo, true);
    this.#parts['photo-status'].textContent = saved
      ? message
      : 'Could not save your profile photo in this browser.';
    return saved;
  }

  async #choosePhoto(signal) {
    const {
      'photo-input': file,
      'photo-status': status,
      'photo-choose': choose,
      'photo-remove': remove,
    } = this.#parts;
    const photo = file.files[0];
    file.value = '';
    if (!photo || choose.disabled) return;
    choose.disabled = remove.disabled = true;
    status.textContent = 'Preparing photo…';
    try {
      const avatar = await avatarOf(photo);
      if (!signal.aborted) this.#savePhoto(avatar, 'Profile photo saved.');
    } catch (error) {
      if (!signal.aborted) status.textContent = error.message;
    } finally {
      choose.disabled = remove.disabled = false;
      if (signal.aborted) status.textContent = '';
    }
  }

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

  paint({ nick = '', photo = '', peer = '' }) {
    paintAvatar(this.#parts.preview, photo, nick.trim(), peer);
    this.#parts['photo-remove'].hidden = !photo;
    this.#parts.peer.textContent = peer.slice(0, PEER_LENGTH);
  }
}

globalThis.customElements.define('xxii-settings-profile', SettingsProfile);
