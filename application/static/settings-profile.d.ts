import type { DeviceRow } from './devices-view.js';

interface SettingsProfile extends HTMLElement {
  nick: string;
  renameDevice: ((device: string, name: string) => Promise<void>) | null;
  paintDeviceName(device: DeviceRow | null): void;
  focusNick(): void;
  set callSettings(settings: { title: string });
  paint(profile: {
    nick: string;
    photo: string;
    hasPhoto: boolean;
    personId: string;
    device: string;
    photoReady: boolean;
  }): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-settings-profile': SettingsProfile;
  }

  interface HTMLElementEventMap {
    'xxii-settings-nick': CustomEvent<string>;
    'xxii-settings-avatar': CustomEvent<string>;
    'xxii-settings-copy-person': CustomEvent<null>;
    'xxii-settings-copy-device': CustomEvent<null>;
  }
}

export { SettingsProfile };
