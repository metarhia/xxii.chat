import { avatarOf, avatarUrlOf, PHOTO_NAME, PHOTO_SIDE } from './avatar.js';
import { AuthorPictures } from './author-pictures.js';
import { holdFile } from './file-client.js';
import { fileUrlOf } from './file-playback.js';
import { isProfileJpeg } from './profile-jpeg.js';
import { isFileItem } from './personal-registry.js';
import { PreviewCache } from './preview-cache.js';
import { textError } from './coded-error.js';
import { personalScope } from './scopes.js';

const NO_FACE = { url: '', checksum: '' };

class OwnProfile {
  avatar = null;
  photo = '';
  #operation = '';
  #request = null;

  constructor(app) {
    this.app = app;
    this.pictures = new AuthorPictures(() => app.forgetPeople());
    this.previews = new PreviewCache({
      pins: () => {
        const pins = new Set();
        const nodes = document.querySelectorAll('[data-photo-checksum]');
        for (const node of nodes) pins.add(node.dataset.photoChecksum);
        return pins;
      },
      show: () => app.scheduleRender(),
      markWaiting: () => {},
      load: async ({ blob, name, scope, mime, size, message }) => {
        const url = fileUrlOf(blob, name, scope, mime, size, message);
        const response = await fetch(url);
        if (!response.ok) return null;
        const bytes = await response.blob();
        const isJpeg = isProfileJpeg(new Uint8Array(await bytes.arrayBuffer()));
        return isJpeg ? bytes : null;
      },
    });
  }

  reset() {
    this.avatar = null;
    this.photo = '';
    this.#operation = '';
    this.#request = null;
    this.pictures.clear();
  }

  apply(next, operation, local = false) {
    const { app } = this;
    const avatar = isFileItem(next) ? next : null;
    const same = avatar?.blob === this.avatar?.blob;
    if (same && operation === this.#operation && !local) return;
    this.#operation = operation;
    this.avatar = avatar;
    this.photo = local ? avatarUrlOf(avatar, app.userId, operation) : '';
    this.#request = null;
    app.updateInterface();
    app.scheduleRender();
    if (!local) this.load();
  }

  async load() {
    const { app, avatar } = this;
    if (!avatar || this.photo || this.#request) return;
    const request = { avatar };
    this.#request = request;
    try {
      const chat = personalScope(app.userId);
      const { blob, size } = avatar;
      const route = { chat, blob, size, operation: this.#operation };
      const result = await app.api.protectedfiles.fetch(route);
      if (this.#request !== request || result.state !== 'complete') return;
      this.photo = avatarUrlOf(avatar, app.userId, this.#operation);
      app.updateInterface();
      app.scheduleRender();
    } catch {
      return;
    } finally {
      if (this.#request === request) this.#request = null;
    }
  }

  canSet() {
    const { app } = this;
    return (
      Boolean(app.userId && app.deviceId) &&
      app.canUsePersonal() &&
      app.personal.device() === app.deviceId
    );
  }

  async set(file, signal) {
    const { app } = this;
    const expected = { userId: app.userId, deviceId: app.deviceId };
    if (!expected.userId || !expected.deviceId) {
      throw textError('error.chat.device');
    }
    const check = () => {
      signal?.throwIfAborted();
      const { userId, deviceId } = app;
      if (userId !== expected.userId || deviceId !== expected.deviceId) {
        throw textError('error.chat.account');
      }
      if (!this.canSet()) {
        throw textError('error.chat.personal');
      }
    };
    await app.personalReady;
    check();
    const photo = file ? await avatarOf(file) : null;
    check();
    let avatar = '';
    if (photo) {
      const chat = personalScope(expected.userId);
      const meta = { chat, name: PHOTO_NAME, mime: 'image/jpeg' };
      const held = await holdFile(app.metacom, photo, meta);
      avatar = { ...held, width: PHOTO_SIDE, height: PHOTO_SIDE };
    }
    check();
    const fields = { avatar };
    await app.personal.act('profile', { type: 'set', fields });
    check();
    const { avatar: stored, operation } = app.personal.read('profile');
    const isHeld = Boolean(photo) && stored?.local === avatar.local;
    const isStored = photo ? isFileItem(stored) || isHeld : stored === '';
    if (!isStored) {
      throw textError('error.chat.photo');
    }
    if (!isHeld) this.apply(stored, operation, true);
  }

  face(author, scope) {
    if (author === this.app.userId) {
      return { id: author, url: this.photo, checksum: '' };
    }
    const known = this.pictures.of(scope, author);
    if (!known) return { id: author, ...NO_FACE };
    const { picture, op } = known;
    const checksum = picture.blob;
    const url = this.previews.get(checksum) ?? '';
    if (!url) {
      const { size } = picture;
      const mime = 'image/jpeg';
      const file = { blob: checksum, checksum, size, mime, scope, message: op };
      this.previews.request({ ...file, name: PHOTO_NAME }).catch(() => {});
    }
    return { id: author, url, checksum };
  }
}

export { OwnProfile };
