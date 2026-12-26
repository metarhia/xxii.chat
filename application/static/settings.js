import './settings-about.js';
import './settings-streaming.js';
import './settings-appearance.js';
import './settings-notifications.js';
import './settings-storage.js';
import './settings-devices.js';
import './settings-profile.js';
import './settings-media.js';
import './settings-network.js';
import './settings-access.js';
import './settings-periods.js';
import './settings-recordings.js';
import './settings-conflicts.js';
import './settings-security.js';
import './settings-shortcuts.js';
import './settings-nav.js';
import './settings-screen.js';
import { Appearance } from './appearance.js';
import { codedError, textError } from './coded-error.js';
import { t } from './locale.js';
import { preferenceEntries, preferences } from './preferences.js';
import {
  PREFIX,
  formatPreference,
  parsePreference,
} from './conflict-strategies.js';
import { LOCK_KEY, lockSettingsOf, lockText } from './session-rules.js';
import { sessionText } from './session-client.js';

const DEFAULT_SECTION = 'profile';
const SECURITY_DONE = {
  enable: 'settings.security.done.enable',
  change: 'settings.security.done.change',
  disable: 'settings.security.done.disable',
};

const securityError = (error) => {
  if (error.code === 'session/wrong') return t('error.session.wrong');
  if (error.code === 'session/wait') return t('error.session.wait');
  if (error instanceof RangeError) return t('error.session.password');
  return sessionText(error);
};

const protectionOutcome = async (session) => {
  try {
    const unlocked = await session.open();
    if (!unlocked) session.lock('request');
    if (session.isProtected) return t('settings.security.outcome.on');
    return t('settings.security.outcome.off');
  } catch {
    return t('settings.security.outcome.unknown');
  }
};

class SettingsView {
  constructor(app, root, nav, hooks) {
    this.app = app;
    this.root = root;
    this.nav = nav;
    this.hooks = hooks;
    const {
      about,
      appearance,
      conflicts,
      media,
      notifications,
      profile,
      recordings,
      security,
      storage,
    } = root.pages;
    this.security = security;
    this.conflicts = conflicts;
    this.about = about;
    this.notifications = notifications;
    this.storage = storage;
    this.profile = profile;
    this.devices = profile.querySelector('xxii-settings-devices');
    this.storage.hooks = hooks;
    this.appearance = new Appearance(window, hooks.personal ?? null);
    const paintSettings = (settings) => {
      appearance.settings = settings;
      notifications.settings = settings;
      media.settings = settings;
    };
    this.appearance.watch(paintSettings);
    paintSettings(this.appearance.settings);
    const report = (error) => {
      paintSettings(this.appearance.settings);
      this.hooks.report?.(error);
    };
    const save = ({ detail }) => {
      const isSaved = this.appearance.set(detail.name, detail.value);
      if (detail.name !== 'language') return;
      if (isSaved) this.applyLanguage().catch(report);
      else report(textError('settings.appearance.language.failed'));
    };
    this.pendingLanguage = false;
    window.addEventListener('languagechange', () => {
      if (this.appearance.storedLanguage === 'system') this.showLanguage();
    });
    root.addEventListener('xxii-appearance-change', save);
    root.addEventListener('xxii-notifications-change', save);
    root.addEventListener('xxii-speech-setting', save);
    about.addEventListener('xxii-about-version', () => hooks.versionAction());
    about.addEventListener('xxii-about-install', () => hooks.install());
    about.addEventListener('xxii-about-copy-log', ({ detail }) => {
      hooks.copy(detail, t('settings.copy.log'));
    });
    profile.addEventListener('xxii-settings-copy-person', () => {
      hooks.copy(hooks.personId(), t('settings.copy.person'));
    });
    profile.addEventListener('xxii-settings-copy-device', () => {
      const device = hooks.device();
      if (device) hooks.copy(device, t('settings.copy.device'));
    });
    recordings.addEventListener('xxii-recordings-open', () => hooks.library());
    conflicts.addEventListener('xxii-conflict-preference', ({ detail }) => {
      this.remember(detail);
    });
    security.addEventListener('xxii-security-action', ({ detail }) => {
      this.secure(detail).catch((error) => {
        security.error = securityError(error);
      });
    });
    security.addEventListener('xxii-security-policy', ({ detail }) => {
      const policy = lockSettingsOf(detail);
      preferences.setItem(LOCK_KEY, lockText(policy));
      hooks.session()?.setPolicy(policy);
      this.paintSecurity();
    });
    nav.addEventListener('xxii-settings-choose', ({ detail }) => {
      if (this.isOpen) this.choose(detail);
      else hooks.open(detail);
    });
    root.addEventListener('xxii-settings-action', ({ detail }) => {
      if (detail === 'sidebar') hooks.sidebar();
      else hooks.close();
    });
    this.select(DEFAULT_SECTION);
    this.nav.selected = '';
  }

  get isOpen() {
    return this.app.viewName === 'settings';
  }

  get isHidden() {
    return this.hooks.isNarrow() && this.root.pane === 'list';
  }

  idOf(section) {
    return this.nav.label(section) !== undefined ? section : DEFAULT_SECTION;
  }

  paintGate() {
    const linked = this.hooks.linked;
    this.devices.hidden = !linked;
    if (linked && this.section === 'profile') {
      linked.show(this.devices, this.profile);
    }
  }

  open(section = '') {
    this.paintGate();
    const isNew = !this.isOpen;
    if (isNew) {
      this.app.setView('settings');
      this.hooks.pushLayer('settings');
    }
    this.choose(section === '' ? this.section : section);
  }

  hide() {
    this.app.setView('');
    this.showList();
    this.nav.selected = '';
  }

  syncStorage() {
    const isShown = this.isOpen && !this.isHidden;
    this.storage.visible = this.section === 'storage' && isShown;
    this.hooks.periods?.(this.section === 'periods' && isShown);
  }

  choose(section) {
    this.root.pane = 'section';
    this.select(section);
    if (this.hooks.isNarrow()) this.hooks.closeSidebar();
  }

  showList() {
    this.devices.querySelector('xxii-pairing').close();
    this.root.pane = 'list';
    this.hooks.preview(false);
    this.syncStorage();
  }

  select(section) {
    const id = this.idOf(section);
    if (id !== 'profile') this.devices.querySelector('xxii-pairing').close();
    this.section = id;
    this.root.select(id, this.nav.label(id));
    this.nav.selected = id;
    this.refresh();
    const isShown = this.isOpen && !this.isHidden;
    this.hooks.preview(id === 'media' && isShown);
    if (id === 'media') this.hooks.devices();
    this.syncStorage();
  }

  refresh() {
    this.about.paint(this.hooks.about());
    if (this.section === 'notifications') {
      this.notifications.refreshPermission();
    }
    if (this.section === 'storage') this.storage.paint();
    if (this.section === 'security') this.paintSecurity();
    if (this.section === 'conflicts') this.paintConflicts();
    const isProfile = this.isOpen && this.section === 'profile';
    if (isProfile && !this.devices.hidden) {
      this.hooks.linked?.show(this.devices, this.profile);
    }
  }

  paintConflicts() {
    const rows = [];
    for (const [entity, text] of preferenceEntries(preferences, PREFIX)) {
      const saved = parsePreference(text);
      if (saved) rows.push({ entity, saved });
    }
    this.conflicts.rows = rows.sort((a, b) => a.entity.localeCompare(b.entity));
  }

  remember({ entity, strategy, resolver }) {
    const key = PREFIX + entity;
    if (strategy === null) preferences.removeItem(key);
    else preferences.setItem(key, formatPreference({ strategy, resolver }));
    this.paintConflicts();
  }

  paintSecurity() {
    const session = this.hooks.session();
    this.security.state = session?.state ?? 'unprotected';
    this.security.policy = lockSettingsOf(preferences.getItem(LOCK_KEY));
  }

  async secure({ action, current, password }) {
    const session = this.hooks.session();
    if (!session) {
      throw codedError('session/worker', t('error.session.worker'));
    }
    if (action === 'lock') return void session.lock('request');
    const run = {
      enable: () => session.enable(password),
      change: () => session.change(current, password),
      disable: () => session.disable(current),
    }[action];
    if (!run) return undefined;
    this.security.busy = true;
    this.security.error = '';
    try {
      await run();
      this.security.done();
      this.hooks.notify(t(SECURITY_DONE[action]));
    } catch (error) {
      const outcome = await protectionOutcome(session);
      this.security.error = `${securityError(error)}. ${outcome}`;
    } finally {
      this.security.busy = false;
      this.paintSecurity();
    }
    return undefined;
  }

  async applyLanguage() {
    if (await this.appearance.saveLanguage()) this.showLanguage();
  }

  showLanguage() {
    this.pendingLanguage = !this.appearance.isLanguageShown;
    if (!this.pendingLanguage) return;
    if (this.hooks.holdsLanguage?.() === true) {
      this.hooks.notify(t('settings.appearance.language.reload'));
      return;
    }
    location.reload();
  }

  releaseLanguage() {
    if (!this.pendingLanguage) return;
    if (this.hooks.holdsLanguage?.() === true) return;
    this.pendingLanguage = !this.appearance.isLanguageShown;
    if (this.pendingLanguage) location.reload();
  }

  sync(key) {
    const isMedia = key === null || key.startsWith('xxii:devices');
    if (this.section === 'media' && isMedia) this.hooks.devices();
    this.refresh();
  }
}

export { SettingsView };
