import { CHAT_SHORTCUTS, localKeys } from './chat-keys.js';
import { helpOf } from './call-keys.js';
import './settings-about.js';
import './settings-streaming.js';
import './settings-appearance.js';
import './settings-notifications.js';
import './settings-storage.js';
import { Appearance } from './appearance.js';
import { canRecognize, canSpeak, canTranscribe } from './speech.js';
import { audioLanguageStatus, canDetectAudioLanguage } from './speech.js';
import { enableAudioLanguageDetection } from './speech.js';
import { languageOptions } from './speech-controls.js';
import { createRow } from './settings-rows.js';
import { element as create, optionOf } from './view.js';

const DEFAULT_SECTION = 'profile';
const SAVED_MS = 1000;
const PEER_LENGTH = 8;

const createKeyRow = ({ keys, label }) => {
  const row = create('div', 'row');
  row.append(create('dt', 'row-label', label));
  const value = create('dd', 'row-keys');
  value.append(create('kbd', '', localKeys(keys)));
  row.append(value);
  return row;
};

const fillKeys = (list, rows) => {
  list.replaceChildren(...rows.map(createKeyRow));
};

class SettingsView {
  #timers = new WeakMap();

  constructor(root, hooks) {
    this.root = root;
    this.hooks = hooks;
    this.app = root.closest('.app');
    this.list = this.app.querySelector('.settings-list');
    this.title = root.querySelector('#settings-section-name');
    this.back = root.querySelector('#settings-back');
    this.buttons = Array.from(this.list.querySelectorAll('button'));
    this.pages = Array.from(root.querySelectorAll('.settings-page'));
    this.section = DEFAULT_SECTION;
    this.about = root.querySelector('xxii-settings-about');
    this.about.addEventListener('xxii-about-version', () =>
      hooks.versionAction(),
    );
    this.about.addEventListener('xxii-about-install', () => hooks.install());
    this.about.addEventListener('xxii-about-copy-log', ({ detail }) =>
      hooks.copy(detail, 'Log copied'),
    );
    this.appearance = new Appearance(window);
    if (canSpeak()) {
      this.setupSpeechLanguage('speechLanguage', 'read-aloud-language', {
        label: 'Read aloud language',
        note: 'Automatic detects the text language when available',
        fallback: 'Automatic',
      });
    }
    if (canRecognize()) {
      const automatic = canTranscribe();
      this.setupSpeechLanguage('dictationLanguage', 'dictation-language', {
        label: 'Speech to text language',
        note: automatic
          ? 'Automatic retries in other languages if the first pass is empty'
          : 'Used for dictation and audio or video transcripts',
        fallback: automatic ? 'Automatic' : 'Browser default',
      });
      if (canDetectAudioLanguage()) this.setupAudioLanguageDetection();
    }
    const appearancePage = root.querySelector('xxii-settings-appearance');
    this.notifications = root.querySelector('xxii-settings-notifications');
    const paintSettings = (settings) => {
      appearancePage.settings = settings;
      this.notifications.settings = settings;
    };
    this.appearance.watch(paintSettings);
    paintSettings(this.appearance.settings);
    const save = ({ detail }) => {
      this.appearance.set(detail.name, detail.value);
    };
    appearancePage.addEventListener('xxii-appearance-change', save);
    this.notifications.addEventListener('xxii-notifications-change', save);
    this.storage = root.querySelector('xxii-settings-storage');
    this.storage.hooks = hooks;
    this.peer = root.querySelector('#peer-id');
    fillKeys(root.querySelector('#keys-chat'), CHAT_SHORTCUTS);
    fillKeys(root.querySelector('#keys-call'), helpOf());
    this.list.addEventListener('click', (event) => {
      const button = event.target.closest('[data-section]');
      if (button) this.choose(button.dataset.section);
    });
    this.back.onclick = () => hooks.closeLayer('settings-section');
    this.app.querySelector('#settings-exit').onclick = () => hooks.close();
    root.querySelector('#settings-close').onclick = () => hooks.close();
    root.querySelector('#peer-copy').onclick = () => hooks.copy(hooks.peer());
    root.querySelector('#open-recordings').onclick = () => hooks.library();
    root.addEventListener('change', (event) => this.flash(event.target));
    this.select(DEFAULT_SECTION);
  }

  get isOpen() {
    return this.app.dataset.view === 'settings';
  }

  setupSpeechLanguage(key, id, { label, note, fallback }) {
    const select = create('select', '');
    select.id = id;
    const audio = this.root.querySelector('[data-group="audio"]');
    audio.append(createRow(label, note, select));
    const paint = () => {
      const selected = this.appearance.settings[key];
      const options = languageOptions(selected).map(([tag, name]) =>
        optionOf(tag, name),
      );
      select.replaceChildren(optionOf('', fallback), ...options);
      select.value = selected;
    };
    select.onchange = () => this.appearance.set(key, select.value);
    select.addEventListener('focus', paint);
    this.appearance.watch(paint);
    globalThis.speechSynthesis?.addEventListener('voiceschanged', paint);
    paint();
  }

  setupAudioLanguageDetection() {
    const download = create('button', 'link-btn', 'Download');
    download.type = 'button';
    download.id = 'audio-language-download';
    const row = createRow(
      'Automatic language detection',
      'Download the browser model to detect languages in audio and video',
      download,
    );
    row.hidden = true;
    this.root.querySelector('[data-group="audio"]').append(row);
    const status = row.querySelector('.row-note');
    status.setAttribute('aria-live', 'polite');
    audioLanguageStatus().then((value) => {
      row.hidden = value !== 'downloadable' && value !== 'downloading';
    });
    download.onclick = async () => {
      download.disabled = true;
      status.textContent = 'Downloading the browser model…';
      try {
        await enableAudioLanguageDetection();
        status.textContent = 'Automatic detection is ready for recordings';
        download.textContent = 'Ready';
      } catch {
        status.textContent = 'Could not download the browser model';
        download.disabled = false;
      }
    };
  }

  get isHidden() {
    return this.hooks.isNarrow() && this.root.dataset.pane === 'list';
  }

  idOf(section) {
    const known = this.buttons.some(
      (button) => button.dataset.section === section,
    );
    return known ? section : DEFAULT_SECTION;
  }

  open(section = '') {
    const isNew = !this.isOpen;
    if (isNew) {
      this.app.dataset.view = 'settings';
      this.hooks.pushLayer('settings');
    }
    if (section === '' && isNew && this.hooks.isNarrow()) {
      this.root.dataset.pane = 'list';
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
    this.root.dataset.pane = 'section';
    this.hooks.pushLayer('settings-section');
    this.hooks.preview(this.section === 'media');
    this.syncStorage();
  }

  showList() {
    this.root.dataset.pane = 'list';
    this.hooks.preview(false);
    this.syncStorage();
  }

  select(section) {
    const id = this.idOf(section);
    this.section = id;
    for (const button of this.buttons) {
      const isCurrent = button.dataset.section === id;
      if (isCurrent) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    for (const page of this.pages) page.hidden = page.dataset.page !== id;
    const current = this.buttons.find(
      (button) => button.dataset.section === id,
    );
    this.title.textContent = current.firstChild.textContent.trim();
    this.refresh();
    const isShown = this.isOpen && !this.isHidden;
    this.hooks.preview(id === 'media' && isShown);
    if (id === 'media') this.hooks.devices();
    this.syncStorage();
  }

  refresh() {
    this.peer.textContent = this.hooks.peer().slice(0, PEER_LENGTH);
    this.about.paint(this.hooks.about());
    if (this.section === 'notifications') {
      this.notifications.refreshPermission();
    }
    if (this.section === 'storage') this.storage.paint();
  }

  flash(control) {
    const isText = control.type === 'text';
    const row = control.closest('.row');
    if (!isText || !row) return;
    const saved = row.querySelector('.saved');
    if (!saved) return;
    clearTimeout(this.#timers.get(saved));
    saved.textContent = 'saved';
    const timer = setTimeout(() => {
      saved.textContent = '';
    }, SAVED_MS);
    this.#timers.set(saved, timer);
  }

  sync(key) {
    const isMedia = key === null || key.startsWith('xxii:devices');
    if (this.section === 'media' && isMedia) this.hooks.devices();
    this.refresh();
  }
}

export { SettingsView };
