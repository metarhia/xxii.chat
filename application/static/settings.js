import './settings-about.js';
import './settings-streaming.js';
import './settings-appearance.js';
import './settings-notifications.js';
import './settings-storage.js';
import './settings-profile.js';
import './settings-media.js';
import './settings-network.js';
import './settings-recordings.js';
import './settings-shortcuts.js';
import './settings-nav.js';
import './settings-screen.js';
import { Appearance } from './appearance.js';

const DEFAULT_SECTION = 'profile';

class SettingsView {
  constructor(app, root, nav, hooks) {
    this.app = app;
    this.root = root;
    this.nav = nav;
    this.hooks = hooks;
    const {
      about,
      appearance,
      media,
      notifications,
      profile,
      recordings,
      storage,
    } = root.pages;
    this.about = about;
    this.notifications = notifications;
    this.storage = storage;
    this.storage.hooks = hooks;
    this.appearance = new Appearance(window);
    const paintSettings = (settings) => {
      appearance.settings = settings;
      notifications.settings = settings;
      media.settings = settings;
    };
    this.appearance.watch(paintSettings);
    paintSettings(this.appearance.settings);
    const save = ({ detail }) => {
      this.appearance.set(detail.name, detail.value);
    };
    root.addEventListener('xxii-appearance-change', save);
    root.addEventListener('xxii-notifications-change', save);
    root.addEventListener('xxii-speech-setting', save);
    about.addEventListener('xxii-about-version', () => hooks.versionAction());
    about.addEventListener('xxii-about-install', () => hooks.install());
    about.addEventListener('xxii-about-copy-log', ({ detail }) => {
      hooks.copy(detail, 'Log copied');
    });
    profile.addEventListener('xxii-settings-copy-peer', () => {
      hooks.copy(hooks.peer());
    });
    recordings.addEventListener('xxii-recordings-open', () => hooks.library());
    nav.addEventListener('xxii-settings-choose', ({ detail }) => {
      this.choose(detail);
    });
    nav.addEventListener('xxii-settings-action', () => hooks.close());
    root.addEventListener('xxii-settings-action', ({ detail }) => {
      if (detail === 'back') hooks.closeLayer('settings-section');
      else hooks.close();
    });
    this.select(DEFAULT_SECTION);
  }

  get isOpen() {
    return this.app.dataset.view === 'settings';
  }

  get isHidden() {
    return this.hooks.isNarrow() && this.root.pane === 'list';
  }

  idOf(section) {
    const known = this.nav.label(section) !== undefined;
    return known ? section : DEFAULT_SECTION;
  }

  open(section = '') {
    const isNew = !this.isOpen;
    if (isNew) {
      this.app.dataset.view = 'settings';
      this.hooks.pushLayer('settings');
    }
    if (section === '' && isNew && this.hooks.isNarrow()) {
      this.root.pane = 'list';
      this.select(this.section);
      return;
    }
    this.choose(section === '' ? this.section : section);
  }

  hide() {
    delete this.app.dataset.view;
    this.showList();
  }

  syncStorage() {
    const isShown = this.isOpen && !this.isHidden;
    this.storage.visible = this.section === 'storage' && isShown;
  }

  choose(section) {
    this.select(section);
    if (!this.hooks.isNarrow()) return;
    this.root.pane = 'section';
    this.hooks.pushLayer('settings-section');
    this.hooks.preview(this.section === 'media');
    this.syncStorage();
  }

  showList() {
    this.root.pane = 'list';
    this.hooks.preview(false);
    this.syncStorage();
  }

  select(section) {
    const id = this.idOf(section);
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
  }

  sync(key) {
    const isMedia = key === null || key.startsWith('xxii:devices');
    if (this.section === 'media' && isMedia) this.hooks.devices();
    this.refresh();
  }
}

export { SettingsView };
