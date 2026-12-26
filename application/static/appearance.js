import { SETTINGS_KEY, read, write, validate } from './app-settings.js';
import { DEFAULTS, backendOf } from './app-settings.js';
import { rememberSpeechLanguage } from './speech.js';
import { preferences } from './preferences.js';
import { chosenLanguage, currentLanguage } from './locale.js';

const LANGUAGE_KEY = 'xxii:language';
const LIGHT_QUERY = '(prefers-color-scheme: light)';
const COLORS = { dark: '#090a0c', light: '#eef1f4' };

const queryOf = (win) => win.matchMedia?.(LIGHT_QUERY) ?? null;

const resolveTheme = (theme, query) => {
  if (theme !== 'system') return theme;
  return query?.matches ? 'light' : 'dark';
};

const paintMeta = (doc, theme) => {
  const scheme = doc.querySelector('meta[name="color-scheme"]');
  const color = doc.querySelector('meta[name="theme-color"]');
  if (scheme) scheme.content = theme;
  if (color) color.content = COLORS[theme];
};

const initialOf = (document, saved) => {
  const meta = document.querySelector('meta[name="xxii-appearance"]');
  const [theme, textSize, density] = (meta?.content ?? '').split(',');
  return validate({
    ...saved,
    theme: theme || saved.theme,
    textSize: textSize || saved.textSize,
    density: density || saved.density,
  });
};

class Appearance {
  constructor(win = window, hub = null, storage = preferences) {
    this.win = win;
    this.hub = hub;
    this.storage = storage;
    this.query = queryOf(win);
    this.settings = initialOf(win.document, read(storage));
    this.listeners = new Set();
    this.apply();
    this.query?.addEventListener('change', () => this.apply());
    win.addEventListener('storage', (event) => this.onStorage(event));
    this.attach();
  }

  get isShared() {
    return this.hub?.enabled('app-settings') === true;
  }

  attach() {
    const { hub } = this;
    if (hub === null) return;
    hub.register('app-settings', backendOf(this.storage));
    hub.subscribe('app-settings', (view) => this.mirror(view));
  }

  mirror(view) {
    if (!this.isShared) return;
    const next = validate(view);
    if (JSON.stringify(this.settings) !== JSON.stringify(next)) {
      this.settings = next;
      this.apply();
    }
    if (this.hub.mode() !== 'replica') return;
    this.storage.setItem?.(LANGUAGE_KEY, next.language);
  }

  get storedLanguage() {
    return this.storage.getItem(LANGUAGE_KEY) ?? this.settings.language;
  }

  get isLanguageShown() {
    const tags = this.win.navigator.languages;
    return chosenLanguage(this.storedLanguage, tags) === currentLanguage();
  }

  async saveLanguage() {
    const { language } = this.settings;
    if (this.isShared) await this.hub.refresh('app-settings');
    if (this.settings.language !== language) return false;
    await this.storage.setItem(LANGUAGE_KEY, language);
    if (this.settings.language !== language) return false;
    if (this.storage.getItem(LANGUAGE_KEY) === language) return true;
    throw new Error('The language is not saved');
  }

  resetIdentity() {
    this.settings = DEFAULTS;
    this.apply();
  }

  get theme() {
    return resolveTheme(this.settings.theme, this.query);
  }

  apply() {
    const doc = this.win.document;
    const root = doc.documentElement;
    root.dataset.theme = this.theme;
    root.dataset.text = this.settings.textSize;
    root.dataset.density = this.settings.density;
    paintMeta(doc, this.theme);
    for (const listener of this.listeners) listener(this.settings);
  }

  onStorage({ key }) {
    if (key !== SETTINGS_KEY && key !== null) return;
    if (this.isShared) return;
    this.settings = read(this.storage);
    this.apply();
  }

  watch(listener) {
    this.listeners.add(listener);
  }

  set(name, value) {
    const before = this.settings;
    const next = validate({ ...before, [name]: value });
    const fields = { [name]: next[name] };
    const action = { type: 'set', fields };
    const isSaved = this.isShared
      ? this.hub.write('app-settings', action)
      : write(this.storage, next);
    if (!isSaved) return false;
    this.settings = next;
    if (name === 'dictationLanguage') {
      const language = this.settings.dictationLanguage || before[name];
      rememberSpeechLanguage(language);
    }
    this.apply();
    return true;
  }
}

export { Appearance };
