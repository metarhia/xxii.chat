import { emit } from './view.js';

const markup = `
<header class="settings-head">
  <button
    id="settings-exit"
    class="settings-exit"
    type="button"
    title="Close settings (Esc)"
  >
    ‹ Settings
  </button>
</header>

<nav class="settings-list" aria-label="Settings sections">
  <button type="button" data-section="profile">Profile</button>
  <button type="button" data-section="appearance">Appearance</button>
  <button type="button" data-section="notifications">
    Notifications
  </button>
  <button type="button" data-section="media">Audio &amp; video</button>
  <button type="button" data-section="network">Network</button>
  <button type="button" data-section="recordings">Recordings</button>
  <button type="button" data-section="streaming">Streaming</button>
  <button type="button" data-section="storage">Storage</button>
  <button type="button" data-section="devices" hidden>Linked devices</button>
  <button type="button" data-section="shortcuts">
    Keyboard shortcuts
  </button>
  <button type="button" data-section="about">
    About
    <span id="about-dot" class="update-dot" hidden>•</span>
  </button>
</nav>
`;

class SettingsNav extends globalThis.HTMLElement {
  #buttons = null;
  #update = null;

  connectedCallback() {
    if (!this.#buttons) {
      this.innerHTML = markup;
      this.#buttons = this.querySelectorAll('button[data-section]');
      this.#update = this.querySelector('#about-dot');
    }
    this.addEventListener('click', this.#click);
  }

  disconnectedCallback() {
    this.removeEventListener('click', this.#click);
  }

  #click = ({ target }) => {
    const button = target.closest('button');
    if (!button) return;
    if (button.id === 'settings-exit') {
      emit(this, 'xxii-settings-action', 'close');
    } else {
      emit(this, 'xxii-settings-choose', button.dataset.section);
    }
  };

  label(section) {
    const current = Array.from(this.#buttons).find(
      (button) => button.dataset.section === section,
    );
    return current?.firstChild.textContent.trim();
  }

  set selected(id) {
    for (const button of this.#buttons) {
      if (button.dataset.section === id) {
        button.setAttribute('aria-current', 'page');
      } else {
        button.removeAttribute('aria-current');
      }
    }
  }

  isShown(section) {
    const found = Array.from(this.#buttons).find(
      (button) => button.dataset.section === section,
    );
    return found !== undefined && !found.hidden;
  }

  set devicesVisible(value) {
    const found = this.querySelector('[data-section="devices"]');
    found.hidden = !value;
  }

  set updateAvailable(value) {
    this.#update.hidden = !value;
  }
}

globalThis.customElements.define('xxii-settings-nav', SettingsNav);
