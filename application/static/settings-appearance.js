import { OPTIONS } from './app-settings.js';
import { createSegments } from './settings-rows.js';
import { element as create } from './view.js';

const SAMPLE_TEXT = 'The quick brown fox jumps over the lazy dog';
const SIZE_LABELS = { s: 'S', m: 'M', l: 'L', xl: 'XL' };
const KEY = 'appearance';
const SELECTOR = 'input[data-appearance]';

const template = document.createElement('template');
template.innerHTML = `
  <h3 class="settings-group">THEME</h3>
  <div class="settings-rows" data-group="theme"></div>
  <h3 class="settings-group">MESSAGES</h3>
  <div class="settings-rows" data-group="messages"></div>
  <p class="settings-note">Browser zoom scales the whole interface</p>
`;

const createSample = () => {
  const sample = create('div', 'sample');
  sample.setAttribute('aria-hidden', 'true');
  sample.append(
    create('span', 'sample-author', 'alex'),
    create('span', 'sample-text', SAMPLE_TEXT),
  );
  return sample;
};

const createChoice = (caption, note, name, labelOf) =>
  createSegments(caption, note, name, OPTIONS[name], { key: KEY, labelOf });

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
    this.querySelector('[data-group="theme"]').append(
      createChoice('Theme', 'System follows the theme of your device', 'theme'),
    );
    this.querySelector('[data-group="messages"]').append(
      createChoice(
        'Message text size',
        'Messages, posts, articles, and the composer',
        'textSize',
        (value) => SIZE_LABELS[value],
      ),
      createSample(),
      createChoice(
        'Density',
        'Space between messages and list items',
        'density',
      ),
    );
    this.#inputs = this.querySelectorAll(SELECTOR);
  }

  #change = ({ target }) => {
    if (!target.checked || !target.matches(SELECTOR)) return;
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
      input.checked = this.#settings[input.dataset[KEY]] === input.value;
    }
  }
}

globalThis.customElements.define('xxii-settings-appearance', AppearancePage);
