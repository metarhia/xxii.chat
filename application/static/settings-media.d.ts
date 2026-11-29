type DeviceSettings = Record<'mic' | 'camera' | 'speaker', string>;

interface MediaCallSettings {
  joinMicOff: boolean;
  joinCameraOff: boolean;
  mirror: boolean;
  noise: string;
  pushToTalk: boolean;
  autoLower: boolean;
}

interface SpeechSettings {
  speechLanguage: string;
  dictationLanguage: string;
}

interface SettingsMedia extends HTMLElement {
  readonly previewControls: { meter: HTMLElement; video: HTMLVideoElement };
  set settings(value: SpeechSettings);
  set callSettings(value: MediaCallSettings);
  paintDevices(view: {
    list: MediaDeviceInfo[];
    saved: DeviceSettings;
    isBlocked: boolean;
    canAsk: boolean;
  }): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-settings-media': SettingsMedia;
  }

  interface HTMLElementEventMap {
    'xxii-speech-setting': CustomEvent<{
      name: keyof SpeechSettings;
      value: string;
    }>;
    'xxii-device-change': CustomEvent<{
      device: keyof DeviceSettings;
      value: string;
    }>;
    'xxii-device-allow': CustomEvent<null>;
    'xxii-speaker-test': CustomEvent<null>;
    'xxii-call-setting': CustomEvent<{
      name: string;
      value: boolean | string | number;
    }>;
  }
}

export {};
