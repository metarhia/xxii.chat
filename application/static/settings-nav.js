import { t } from './locale.js';
import { sidebarButton } from './sidebar-row.js';
import { emit } from './view.js';

const SECTIONS = [
  ['profile', 'profile'],
  ['appearance', 'appearance'],
  ['notifications', 'bell'],
  ['media', 'av'],
  ['network', 'network'],
  ['access', 'people'],
  ['periods', 'clock'],
  ['recordings', 'recordings'],
  ['streaming', 'studio'],
  ['storage', 'storage'],
  ['conflicts', 'sync'],
  ['security', 'lock'],
  ['shortcuts', 'keyboard'],
  ['about', 'info'],
];

class SettingsNav extends globalThis.HTMLElement {
  #buttons = null;
  #update = null;

  connectedCallback() {
    if (!this.#buttons) {
      const doc = this.ownerDocument;
      const nav = doc.createElement('nav');
      nav.className = 'settings-list list';
      nav.setAttribute('aria-label', t('settings.nav.aria'));
      this.#buttons = SECTIONS.map(([section, icon]) => {
        const label = t(`settings.nav.${section}`);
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
