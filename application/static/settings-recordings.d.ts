interface SettingsRecordings extends HTMLElement {
  set callSettings(value: {
    recordingCamera: boolean;
    recordingMic: boolean;
    recordingScreen: boolean;
    recordingScreenAudio: boolean;
    recordingLayout: string;
    recordingAudio: string;
    recordingQuality: string;
  });
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-settings-recordings': SettingsRecordings;
  }

  interface HTMLElementEventMap {
    'xxii-recordings-open': CustomEvent<null>;
  }
}

export {};
