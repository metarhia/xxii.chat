import { OPTIONS } from './app-settings.js';
import { t } from './locale.js';
import { fill } from './locale-view.js';
import { createRow, createSegments, createSelect } from './settings-rows.js';
import { element as create } from './view.js';

const SIZE_LABELS = { s: 'S', m: 'M', l: 'L', xl: 'XL' };
const KEY = 'appearance';
const SELECTOR = '[data-appearance]';

const template = document.createElement('template');
template.innerHTML = `
  <h3 class="settings-group" data-t="settings.appearance.theme.group"></h3>
  <div class="settings-rows" data-group="theme"></div>
  <h3 class="settings-group" data-t="settings.appearance.messages.group"></h3>
  <div class="settings-rows" data-group="messages"></div>
  <h3 class="settings-group" data-t="settings.appearance.language.group"></h3>
  <div class="settings-rows" data-group="language"></div>
`;

const createSample = () => {
  const sample = create('div', 'sample');
  sample.setAttribute('aria-hidden', 'true');
  sample.append(
    create('span', 'sample-author', '@alex'),
    create('span', 'sample-text', t('settings.appearance.sample')),
  );
  return sample;
};

const labelOf = (name) => (value) => {
  if (name === 'textSize') return SIZE_LABELS[value];
  return t(`settings.appearance.${name}.${value}`);
};

const createChoice = (name) =>
  createSegments(
    t(`settings.appearance.${name}`),
    t(`settings.appearance.${name}.note`),
    name,
    OPTIONS[name],
    { key: KEY, labelOf: labelOf(name) },
  );

const languageName = (tag) => {
  if (tag === 'system') return t('settings.appearance.language.system');
  const names = new Intl.DisplayNames([tag], { type: 'language' });
  return names.of(tag) ?? tag;
};

const createLanguage = () => {
  const select = createSelect('language', OPTIONS.language, languageName);
  select.dataset.appearance = 'language';
  delete select.dataset.setting;
  return createRow(
    t('settings.appearance.language'),
    t('settings.appearance.language.note'),
    select,
  );
};

class AppearancePage extends globalThis.HTMLElement {
  #inputs = null;
  #settings = null;

  set settings(settings) {
    this.#settings = settings;
    this.#paint();
  }

  connectedCallback() {
    if (!this.#inputs) this.#mount();
    this.addEventListener('change', this.#change);
    this.#paint();
  }

  disconnectedCallback() {
    this.removeEventListener('change', this.#change);
  }

  #mount() {
    this.append(template.content.cloneNode(true));
    fill(this);
    this.querySelector('[data-group="theme"]').append(createChoice('theme'));
    this.querySelector('[data-group="messages"]').append(
      createChoice('textSize'),
      createSample(),
      createChoice('density'),
    );
    this.querySelector('[data-group="language"]').append(createLanguage());
    this.#inputs = this.querySelectorAll(SELECTOR);
  }

  #change = ({ target }) => {
    if (!target.matches(SELECTOR)) return;
    if (target.type === 'radio' && !target.checked) return;
    const detail = { name: target.dataset[KEY], value: target.value };
    this.dispatchEvent(
      new globalThis.CustomEvent('xxii-appearance-change', {
        detail,
        bubbles: true,
        composed: true,
      }),
    );
  };

  #paint() {
    if (!this.isConnected || !this.#inputs || !this.#settings) return;
    for (const input of this.#inputs) {
      const value = this.#settings[input.dataset[KEY]];
      if (input.tagName === 'SELECT') input.value = value;
      else input.checked = value === input.value;
    }
  }
}

globalThis.customElements.define('xxii-settings-appearance', AppearancePage);
