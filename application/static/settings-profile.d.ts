interface SettingsProfile extends HTMLElement {
  nick: string;
  focusNick(): void;
  set callSettings(settings: { title: string });
  paint(profile: {
    nick: string;
    photo: string;
    peer: string;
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
    'xxii-settings-copy-peer': CustomEvent<null>;
    'xxii-settings-copy-device': CustomEvent<null>;
  }
}

export {};
