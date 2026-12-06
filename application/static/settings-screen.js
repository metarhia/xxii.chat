import { emit } from './view.js';

const markup = `
<header class="settings-header">
  <button
    id="settings-back"
    class="link-btn settings-back"
    type="button"
    title="Close settings"
    aria-label="Close settings"
  >
    ‹
  </button>
  <h2 class="settings-title">
    Settings / <span id="settings-section-name"></span>
  </h2>
  <button
    id="settings-close"
    class="link-btn"
    type="button"
    title="Close settings (Esc)"
    aria-label="Close settings"
  >
    ×
  </button>
</header>
<div class="settings-body">
  <div class="settings-content">
    <xxii-settings-profile class="settings-page" data-page="profile">
    </xxii-settings-profile>

    <xxii-settings-appearance
      class="settings-page"
      data-page="appearance"
    ></xxii-settings-appearance>

    <xxii-settings-notifications
      class="settings-page"
      data-page="notifications"
    ></xxii-settings-notifications>

    <xxii-settings-media class="settings-page" data-page="media">
    </xxii-settings-media>

    <xxii-settings-network class="settings-page" data-page="network">
    </xxii-settings-network>

    <xxii-settings-recordings class="settings-page" data-page="recordings">
    </xxii-settings-recordings>

    <xxii-settings-streaming
      class="settings-page"
      data-page="streaming"
    ></xxii-settings-streaming>

    <xxii-settings-storage
      class="settings-page"
      data-page="storage"
    ></xxii-settings-storage>

    <xxii-settings-shortcuts class="settings-page" data-page="shortcuts">
    </xxii-settings-shortcuts>

    <xxii-settings-about
      class="settings-page"
      data-page="about"
    ></xxii-settings-about>
  </div>
</div>
<footer class="settings-bar"></footer>
`;

class SettingsScreen extends globalThis.HTMLElement {
  #pages = null;
  #title = null;
  #back = null;

  connectedCallback() {
    if (!this.#pages) {
      this.innerHTML = markup;
      this.#title = this.querySelector('#settings-section-name');
      this.#back = this.querySelector('#settings-back');
      this.#paintBack();
      this.#pages = Object.fromEntries(
        Array.from(this.querySelectorAll('[data-page]'), (page) => [
          page.dataset.page,
          page,
        ]),
      );
    }
    this.addEventListener('click', this.#click);
  }

  disconnectedCallback() {
    this.removeEventListener('click', this.#click);
  }

  #click = ({ target }) => {
    const button = target.closest('button');
    if (!button) return;
    if (button.id === 'settings-close') {
      emit(this, 'xxii-settings-action', 'close');
      return;
    }
    if (button.id !== 'settings-back') return;
    const toList = this.dataset.pane === 'section';
    const action = toList ? 'back' : 'close';
    emit(this, 'xxii-settings-action', action);
  };

  #paintBack() {
    if (!this.#back) return;
    const toList = this.dataset.pane === 'section';
    const label = toList ? 'Back' : 'Close settings';
    this.#back.title = label;
    this.#back.setAttribute('aria-label', label);
  }

  get pages() {
    return this.#pages;
  }

  get pane() {
    return this.dataset.pane;
  }

  set pane(value) {
    this.dataset.pane = value;
    this.#paintBack();
  }

  select(id, title) {
    for (const [key, page] of Object.entries(this.#pages)) {
      page.hidden = key !== id;
    }
    this.#title.textContent = title;
  }
}

globalThis.customElements.define('xxii-settings', SettingsScreen);
