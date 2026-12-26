import { menuButton } from './icons.js';
import { fill } from './locale-view.js';
import { emit } from './view.js';

const markup = `
<header class="settings-header">
  <h2 class="settings-title">
    <span data-t="settings.screen.title"></span> / <span
      id="settings-section-name"></span>
  </h2>
  <button
    id="settings-close"
    class="link-btn"
    type="button"
    data-t-title="settings.screen.close"
    data-t-aria="settings.screen.close.aria"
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

    <xxii-settings-access class="settings-page" data-page="access">
    </xxii-settings-access>

    <xxii-settings-periods class="settings-page" data-page="periods">
    </xxii-settings-periods>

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

    <xxii-settings-conflicts
      class="settings-page"
      data-page="conflicts"
    ></xxii-settings-conflicts>

    <xxii-settings-security
      class="settings-page"
      data-page="security"
    ></xxii-settings-security>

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

  connectedCallback() {
    if (!this.#pages) {
      this.innerHTML = markup;
      fill(this);
      const menu = menuButton(this.ownerDocument);
      menu.id = 'settings-menu';
      this.querySelector('header').prepend(menu);
      this.#title = this.querySelector('#settings-section-name');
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
    if (button.id === 'settings-menu') {
      emit(this, 'xxii-settings-action', 'sidebar');
      return;
    }
    if (button.id === 'settings-close') {
      emit(this, 'xxii-settings-action', 'close');
    }
  };

  get pages() {
    return this.#pages;
  }

  get pane() {
    return this.dataset.pane;
  }

  set pane(value) {
    this.dataset.pane = value;
  }

  select(id, title) {
    for (const [key, page] of Object.entries(this.#pages)) {
      page.hidden = key !== id;
    }
    this.#title.textContent = title;
  }
}

globalThis.customElements.define('xxii-settings', SettingsScreen);
