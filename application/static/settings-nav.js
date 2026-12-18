import { sidebarButton } from './sidebar-row.js';
import { emit } from './view.js';

const SECTIONS = [
  ['profile', 'profile', 'Profile'],
  ['appearance', 'appearance', 'Appearance'],
  ['notifications', 'bell', 'Notifications'],
  ['media', 'av', 'Audio & video'],
  ['network', 'network', 'Network'],
  ['access', 'people', 'Node access'],
  ['periods', 'clock', 'Node history'],
  ['recordings', 'recordings', 'Recordings'],
  ['streaming', 'studio', 'Streaming'],
  ['storage', 'storage', 'Storage'],
  ['conflicts', 'sync', 'Sync conflicts'],
  ['security', 'lock', 'Security'],
  ['shortcuts', 'keyboard', 'Keyboard shortcuts'],
  ['about', 'info', 'About'],
];

class SettingsNav extends globalThis.HTMLElement {
  #buttons = null;
  #update = null;

  connectedCallback() {
    if (!this.#buttons) {
      const doc = this.ownerDocument;
      const nav = doc.createElement('nav');
      nav.className = 'settings-list list';
      nav.setAttribute('aria-label', 'Settings sections');
      this.#buttons = SECTIONS.map(([section, icon, label]) => {
        const button = sidebarButton(doc, { icon, label });
        button.dataset.section = section;
        if (section !== 'about') return button;
        const dot = doc.createElement('span');
        dot.id = 'about-dot';
        dot.className = 'update-dot';
        dot.hidden = true;
        dot.textContent = '•';
        button.append(dot);
        this.#update = dot;
        return button;
      });
      nav.append(...this.#buttons);
      this.append(nav);
    }
    this.addEventListener('click', this.#click);
  }

  disconnectedCallback() {
    this.removeEventListener('click', this.#click);
  }

  #click = ({ target }) => {
    const button = target.closest('button');
    if (!button) return;
    emit(this, 'xxii-settings-choose', button.dataset.section);
  };

  label(section) {
    const current = this.#buttons.find(
      (button) => button.dataset.section === section,
    );
    return current?.querySelector('.sidebar-row-label')?.textContent;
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

  set updateAvailable(value) {
    this.#update.hidden = !value;
  }
}

globalThis.customElements.define('xxii-settings-nav', SettingsNav);
