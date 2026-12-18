import { isIceUrl, readIce, writeIce, buildIce } from './ice.js';
import { captureLocalPreferences, preferencesFor } from './preferences.js';
import { resetSettings, resetPersonal } from './settings-reset.js';
import { clearSiteData, announceCleared } from './site-data.js';
import { plural } from './view.js';

class DeviceActions {
  isChecking = false;
  #notified = '';
  #ice = null;

  constructor(app) {
    this.app = app;
  }

  showVersion({ version, next }) {
    const { app } = this;
    app.settingsNav.updateAvailable = Boolean(next);
    app.profileRow.paintVersion({ version, next });
    app.settings?.refresh();
    if (!next || next === this.#notified) return;
    this.#notified = next;
    app.showNotification(`Version ${next} is ready · restart`);
  }

  versionClick() {
    const update = this.app.nextVersion ? this.#applyRelease() : null;
    const action = update ?? this.checkNow();
    action.catch((error) => this.app.report(error));
  }

  async #applyRelease() {
    const { app } = this;
    this.#setChecking(true);
    try {
      const installed = await app.restart();
      if (installed === false) {
        app.showNotification('The update could not be installed', 'warning');
      }
    } finally {
      if (!app.isRestarting) this.#setChecking(false);
    }
  }

  #setChecking(isChecking) {
    this.isChecking = isChecking;
    this.app.profileRow.setVersionBusy(isChecking);
    this.app.settings.refresh();
  }

  async checkNow() {
    this.#setChecking(true);
    try {
      const next = await this.app.checkUpdate(true);
      const text = next
        ? `Version ${next} is ready`
        : 'This is the latest version';
      this.app.showNotification(text);
    } finally {
      this.#setChecking(false);
    }
  }

  showInstall(visible = true) {
    const { app } = this;
    if (!visible) {
      app.prompt = null;
      app.showNotification('App installed successfully!');
    }
    app.settings.refresh();
  }

  async clearDevice() {
    const { app } = this;
    app.logger.log('Clearing all data on this device...');
    const failed = await clearSiteData();
    if (failed.length === 0) {
      app.logger.log('All data on this device cleared');
      announceCleared();
      app.isRestarting = true;
      return void location.replace('/');
    }
    for (const { part, error } of failed) {
      app.logger.log(`Could not clear ${part}:`, error.message);
    }
    const parts = failed.map(({ part }) => part).join(', ');
    const text = `Could not clear ${parts}. Close other tabs and try again`;
    app.showNotification(text, 'error');
  }

  async deleteRecordings() {
    const { app } = this;
    try {
      const { removed, failed } = await app.recordings.removeAll();
      app.logger.log(`Recordings deleted: ${removed}, failed: ${failed}`);
      const text = `Deleted ${plural(removed, 'recording', 'recordings')}`;
      if (failed === 0) app.showNotification(text);
      else app.showNotification(`${text}, ${failed} failed`, 'warning');
    } catch (error) {
      app.logger.log('Recordings delete failed:', error.message);
      app.showNotification('Could not delete recordings', 'error');
    }
    app.refreshRecordings();
  }

  async resetIdentity() {
    const { app } = this;
    try {
      await app.identity.reset();
      app.logger.log('Device identity reset');
      app.showNotification('Device identity reset');
    } catch (error) {
      app.logger.log('Identity reset failed:', error.message);
      app.showNotification('Could not reset device identity', 'error');
    }
  }

  async resetSettings(scope = 'device') {
    const { app } = this;
    const { storage, active } = captureLocalPreferences();
    try {
      await resetSettings(storage, () => {
        if (!active()) throw new Error('Local preference account changed');
        return resetPersonal(app.personal, scope);
      });
    } catch {
      return void app.showNotification('Could not reset settings', 'error');
    }
    this.forgetIce();
    this.renderIce();
    app.callStage?.volume?.forget();
    window.dispatchEvent(new window.StorageEvent('storage', { key: null }));
    app.logger.log('Settings reset');
    app.showNotification('Settings reset');
  }

  #iceSettings() {
    return readIce(preferencesFor(this.app.userId));
  }

  renderIce() {
    this.app.settingsScreen.pages.network.settings = this.#iceSettings();
  }

  forgetIce() {
    this.#ice = null;
  }

  commitIce(settings) {
    const saved = writeIce(preferencesFor(this.app.userId), settings);
    this.forgetIce();
    if (!saved) {
      this.app.showNotification('Could not save network settings', 'error');
    }
    this.renderIce();
    return saved;
  }

  saveIceFlags(flags) {
    this.commitIce({ ...this.#iceSettings(), ...flags });
  }

  addIceServer(server) {
    if (!isIceUrl(server.url)) {
      this.app.showNotification('Use a stun: or turn: URL', 'warning');
      return false;
    }
    const settings = this.#iceSettings();
    const servers = settings.servers.concat(server);
    return this.commitIce({ ...settings, servers });
  }

  removeIceServer(index) {
    if (!Number.isInteger(index)) return;
    const settings = this.#iceSettings();
    const servers = settings.servers.toSpliced(index, 1);
    this.commitIce({ ...settings, servers });
  }

  async iceConfiguration(now = Date.now()) {
    const cache = this.#ice;
    if (cache && now < cache.freshUntil) return cache.value;
    const host = location.hostname;
    const servers = await this.app.api.ice.servers({ host });
    const built = buildIce({ servers, settings: this.#iceSettings() });
    const { iceServers, iceTransportPolicy, freshUntil } = built;
    const value = { iceServers, iceTransportPolicy };
    this.#ice = { freshUntil, value };
    return value;
  }
}

export { DeviceActions };
