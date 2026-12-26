import { isIceUrl, readIce, writeIce, buildIce } from './ice.js';
import { t } from './locale.js';
import { captureLocalPreferences, preferencesFor } from './preferences.js';
import { resetSettings, resetPersonal } from './settings-reset.js';
import { clearSiteData, announceCleared } from './site-data.js';
import { partText, partsText } from './site-data.js';

const ICE_KEEP_MS = 60 * 1000;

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
    app.showNotification(t('settings.device.version.ready', { version: next }));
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
        app.showNotification(t('settings.device.update.failed'), 'warning');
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
        ? t('settings.device.version.available', { version: next })
        : t('settings.device.version.latest');
      this.app.showNotification(text);
    } finally {
      this.#setChecking(false);
    }
  }

  showInstall(visible = true) {
    const { app } = this;
    if (!visible) {
      app.prompt = null;
      app.showNotification(t('settings.device.installed'));
    }
    app.settings.refresh();
  }

  async clearDevice() {
    const { app } = this;
    app.logger.log(t('settings.device.log.clearing'));
    const failed = await clearSiteData();
    if (failed.length === 0) {
      app.logger.log(t('settings.device.log.cleared'));
      announceCleared();
      app.isRestarting = true;
      return void location.replace('/');
    }
    for (const { part, error } of failed) {
      app.logger.log(
        t('settings.device.log.clearPart', { part: partText(part) }),
        error.message,
      );
    }
    const parts = partsText(failed);
    const text = t('settings.device.clear.failed', { parts });
    app.showNotification(text, 'error');
  }

  async deleteRecordings() {
    const { app } = this;
    try {
      const { removed, failed } = await app.recordings.removeAll();
      app.logger.log(t('settings.device.log.recordings', { removed, failed }));
      const text = t('settings.device.recordings.deleted', {
        count: removed,
      });
      if (failed === 0) {
        app.showNotification(text);
      } else {
        app.showNotification(
          t('settings.device.recordings.failed', {
            count: removed,
            failed,
          }),
          'warning',
        );
      }
    } catch (error) {
      app.logger.log(t('settings.device.log.recordingsFailed'), error.message);
      app.showNotification(
        t('settings.device.recordings.deleteFailed'),
        'error',
      );
    }
    app.refreshRecordings();
  }

  async resetIdentity() {
    const { app } = this;
    try {
      await app.identity.reset();
      app.logger.log(t('settings.device.log.identity'));
      app.showNotification(t('settings.device.identity.reset'));
    } catch (error) {
      app.logger.log(t('settings.device.log.identityFailed'), error.message);
      app.showNotification(t('settings.device.identity.failed'), 'error');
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
      return void app.showNotification(
        t('settings.device.settings.failed'),
        'error',
      );
    }
    this.forgetIce();
    this.renderIce();
    app.callStage?.volume?.forget();
    window.dispatchEvent(new window.StorageEvent('storage', { key: null }));
    app.logger.log(t('settings.device.log.settings'));
    app.showNotification(t('settings.device.settings.reset'));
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
      this.app.showNotification(t('settings.device.ice.failed'), 'error');
    }
    this.renderIce();
    return saved;
  }

  saveIceFlags(flags) {
    this.commitIce({ ...this.#iceSettings(), ...flags });
  }

  addIceServer(server) {
    if (!isIceUrl(server.url)) {
      this.app.showNotification(t('settings.device.ice.url'), 'warning');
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
    let servers;
    try {
      servers = await this.app.api.ice.servers({ host });
    } catch (error) {
      const isKept = cache && cache === this.#ice;
      if (isKept && now < cache.validUntil) return cache.value;
      throw error;
    }
    const built = buildIce({ servers, settings: this.#iceSettings() });
    const { iceServers, iceTransportPolicy, freshUntil } = built;
    const value = { iceServers, iceTransportPolicy };
    const until = Math.min(freshUntil, now + ICE_KEEP_MS);
    this.#ice = { freshUntil: until, validUntil: freshUntil, value };
    return value;
  }
}

export { DeviceActions };
