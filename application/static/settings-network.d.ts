interface IceServer {
  url: string;
  username: string;
  credential: string;
}

interface IceFlags {
  publicStun: boolean;
  forceRelay: boolean;
}

interface SettingsNetwork extends HTMLElement {
  set settings(value: IceFlags & { servers: IceServer[] });
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-settings-network': SettingsNetwork;
  }

  interface HTMLElementEventMap {
    'xxii-network-flags': CustomEvent<IceFlags>;
    'xxii-network-add': CustomEvent<IceServer>;
    'xxii-network-remove': CustomEvent<number>;
    'xxii-network-hosted': CustomEvent<'chat' | 'feed'>;
  }
}

export {};
