export type SettingsSection =
  | 'profile'
  | 'appearance'
  | 'notifications'
  | 'media'
  | 'network'
  | 'access'
  | 'recordings'
  | 'streaming'
  | 'storage'
  | 'conflicts'
  | 'shortcuts'
  | 'about';

interface SettingsNav extends HTMLElement {
  label(section: string): string | undefined;
  set selected(section: SettingsSection);
  set updateAvailable(value: boolean);
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-settings-nav': SettingsNav;
  }

  interface HTMLElementEventMap {
    'xxii-settings-choose': CustomEvent<SettingsSection>;
  }
}
