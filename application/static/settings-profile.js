import { createIcon } from './icons.js';
import { t } from './locale.js';
import { fill } from './locale-view.js';
import { paintAvatar } from './profile-row.js';
import {
  mountCallFields,
  callFieldChange,
  syncFields,
} from './settings-call-fields.js';
import { emit } from './view.js';

const markup = `
<section class="profile-section" aria-labelledby="profile-account-heading">
<h3 id="profile-account-heading" class="settings-group"
  data-t="settings.profile.heading"></h3>
<div class="profile-card">
<div class="profile-photo">
  <div class="profile-photo-frame">
    <span id="profile-preview" class="profile-avatar"
      aria-hidden="true">?</span>
    <div class="profile-photo-actions">
      <button id="profile-photo-choose" class="icon-btn" type="button"
        data-t-title="settings.profile.photo.choose"
        data-t-aria="settings.profile.photo.choose.aria" disabled>
      </button>
      <button id="profile-photo-remove" class="icon-btn" type="button"
        data-t-title="settings.profile.photo.remove"
        data-t-aria="settings.profile.photo.remove.aria" disabled>
      </button>
    </div>
  </div>
  <input
    id="profile-photo-input"
    type="file"
    accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
    hidden
  />
  <p id="profile-photo-status" class="row-note" role="status"></p>
</div>
<div class="profile-card-fields">
<label class="row">
  <span class="row-text">
    <span class="row-label" data-t="settings.profile.nick"></span>
  </span>
  <span class="row-field">
    <span class="saved" role="status"></span>
    <input
      id="username-input"
      type="text"
      maxlength="32"
      data-t-placeholder="settings.profile.nick.placeholder"
      autocomplete="off"
    />
  </span>
</label>
<div class="settings-rows" data-group="profile"></div>
</div>
</div>
<div class="row">
  <span class="row-text">
    <span class="row-label" data-t="settings.profile.person"></span>
  </span>
  <span class="row-field">
    <code id="person-id" class="id-preview" translate="no"></code>
    <button id="person-copy" class="link-btn" type="button"
      data-t="settings.profile.person.copy"
      data-t-aria="settings.profile.person.copy.aria" disabled>
    </button>
  </span>
</div>
</section>
<section class="profile-section" aria-labelledby="profile-device-heading">
<h3 id="profile-device-heading" class="settings-group"
  data-t="settings.profile.device.heading"></h3>
<form id="device-name-form" class="row">
  <div class="row-text">
    <label class="row-label" for="device-name-input"
      data-t="settings.profile.device.name"></label>
    <span id="device-name-status" class="row-note" role="status"></span>
  </div>
  <input id="device-name-input" type="text" maxlength="32"
    autocomplete="off"
    data-t-placeholder="settings.profile.device.placeholder" disabled />
</form>
<div class="row">
  <span class="row-text">
    <span class="row-label" data-t="settings.profile.device.id"></span>
  </span>
  <span class="row-field">
    <code id="device-id" class="id-preview" translate="no"></code>
    <button id="device-copy" class="link-btn" type="button"
      data-t="settings.profile.device.copy"
      data-t-aria="settings.profile.device.copy.aria" disabled></button>
  </span>
</div>
</section>
<xxii-settings-devices hidden></xxii-settings-devices>
`;

const SAVED_MS = 1000;
const DEVICE_SAVE_MS = 500;

const paintId = (node, value) => {
  node.textContent = value;
  node.title = value;
};

class SettingsProfile extends globalThis.HTMLElement {
  savePhoto = null;
  renameDevice = null;
  #parts = null;
  #connection = null;
  #timers = new Map();
  #photoReady = false;
  #hasPhoto = false;
  #photoBusy = false;
  #namedDevice = null;
  #savingDevice = false;
  #deviceSaveTimer = null;

  connectedCallback() {
    if (this.#connection) return;
    if (!this.#parts) {
      this.innerHTML = markup;
      fill(this);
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
      const doc = this.ownerDocument;
      this.#parts['photo-choose'].append(createIcon('edit', doc));
      this.#parts['photo-remove'].append(createIcon('delete', doc));
      this.#parts.nick = this.querySelector('#username-input');
      this.#parts.personId = this.querySelector('#person-id');
      this.#parts.copyPerson = this.querySelector('#person-copy');
      this.#parts.device = this.querySelector('#device-id');
      this.#parts.copyDevice = this.querySelector('#device-copy');
      for (const part of ['name-form', 'name-input', 'name-status']) {
        this.#parts[part] = this.querySelector(`#device-${part}`);
      }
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
    this.#parts['name-form'].addEventListener(
      'submit',
      (event) => {
        event.preventDefault();
        this.#saveDevice();
      },
      { signal },
    );
    this.#parts['name-input'].addEventListener('input', this.#editDevice, {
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
    clearTimeout(this.#deviceSaveTimer);
  }

  #saveNick() {
    emit(this, 'xxii-settings-nick', this.nick);
  }

  #change = ({ target }) => {
    if (target === this.#parts['name-input']) return void this.#saveDevice();
    if (target === this.#parts.nick) this.#saveNick();
    else callFieldChange(this, target);
    if (target.type !== 'text') return;
    const saved = target.closest('.row')?.querySelector('.saved');
    if (!saved) return;
    clearTimeout(this.#timers.get(saved));
    saved.textContent = t('settings.profile.saved');
    const timer = setTimeout(() => {
      saved.textContent = '';
      this.#timers.delete(saved);
    }, SAVED_MS);
    this.#timers.set(saved, timer);
  };

  #click = ({ target }) => {
    const id = target.closest('button')?.id;
    if (id === 'person-copy') emit(this, 'xxii-settings-copy-person');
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
    this.#parts['photo-remove'].disabled = disabled || !this.#hasPhoto;
  }

  async #changePhoto(file) {
    const { 'photo-status': status } = this.#parts;
    const { signal } = this.#connection;
    if (!this.#photoReady || this.#photoBusy || !this.savePhoto) return false;
    this.#photoBusy = true;
    this.#paintPhotoControls();
    status.textContent = file
      ? t('settings.profile.photo.preparing')
      : t('settings.profile.photo.removing');
    try {
      await this.savePhoto(file, signal);
      if (signal.aborted) return false;
      status.textContent = '';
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

  paintDeviceName(device) {
    const previous = this.#namedDevice;
    const field = this.#parts['name-input'];
    if (device?.deviceId !== previous?.deviceId) {
      clearTimeout(this.#deviceSaveTimer);
      this.#parts['name-status'].textContent = '';
      field.value = device?.label ?? '';
    } else if (!this.#savingDevice && field.value === previous?.label) {
      field.value = device.label;
    }
    this.#namedDevice = device;
    field.disabled = !device?.actions.rename;
  }

  #editDevice = () => {
    this.#parts['name-status'].textContent = '';
    clearTimeout(this.#deviceSaveTimer);
    this.#deviceSaveTimer = setTimeout(this.#saveDevice, DEVICE_SAVE_MS);
  };

  #saveDevice = async () => {
    clearTimeout(this.#deviceSaveTimer);
    const { 'name-input': field, 'name-status': status } = this.#parts;
    const device = this.#namedDevice;
    if (this.#savingDevice || field.disabled || !this.renameDevice) return;
    const value = field.value;
    const name = value.trim();
    if (name ? name === device.label : !device.isRenamed) return;
    this.#savingDevice = true;
    status.textContent = '';
    try {
      await this.renameDevice(device.deviceId, name);
      if (this.#namedDevice?.deviceId !== device.deviceId) return;
      if (field.value === value) field.value = name || device.name;
    } catch {
      if (
        this.#namedDevice?.deviceId === device.deviceId &&
        field.value === value
      ) {
        status.textContent = t('settings.profile.device.saveFailed');
      }
    } finally {
      this.#savingDevice = false;
      if (this.#connection && field.value !== value) this.#saveDevice();
    }
  };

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
    personId = '',
    device = '',
    photoReady,
  }) {
    paintAvatar(this.#parts.preview, photo, nick.trim(), personId);
    this.#hasPhoto = hasPhoto;
    this.#photoReady = photoReady === true;
    this.#paintPhotoControls();
    paintId(this.#parts.personId, personId);
    paintId(this.#parts.device, device);
    this.#parts.copyPerson.disabled = !personId;
    this.#parts.copyDevice.disabled = !device;
  }
}

globalThis.customElements.define('xxii-settings-profile', SettingsProfile);
