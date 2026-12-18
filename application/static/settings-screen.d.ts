import type { SettingsSection } from './settings-nav.js';

type SettingsPages = {
  [
    Section in SettingsSection
  ]: `xxii-settings-${Section}` extends keyof HTMLElementTagNameMap
    ? HTMLElementTagNameMap[`xxii-settings-${Section}`]
    : HTMLElement;
};

interface SettingsScreen extends HTMLElement {
  readonly pages: SettingsPages;
  pane: 'list' | 'section';
  select(section: SettingsSection, title: string): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-settings': SettingsScreen;
  }

  interface HTMLElementEventMap {
    'xxii-settings-action': CustomEvent<'back' | 'close'>;
  }
}
