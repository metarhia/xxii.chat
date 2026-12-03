export type SettingsSection =
  | 'profile'
  | 'appearance'
  | 'notifications'
  | 'media'
  | 'network'
  | 'recordings'
  | 'streaming'
  | 'storage'
  | 'devices'
  | 'shortcuts'
  | 'about';

interface SettingsNav extends HTMLElement {
  label(section: string): string | undefined;
  isShown(section: string): boolean;
  set devicesVisible(value: boolean);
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
