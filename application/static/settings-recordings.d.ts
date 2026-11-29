interface SettingsRecordings extends HTMLElement {
  readonly canPickFolder: boolean;
  set callSettings(value: {
    recordingLayout: string;
    recordingAudio: string;
    recordingQuality: string;
    recordingTarget: string;
    recordingSegment: number;
  });
  set folderBusy(value: boolean);
  set folderName(value: string);
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-settings-recordings': SettingsRecordings;
  }

  interface HTMLElementEventMap {
    'xxii-recordings-open': CustomEvent<null>;
    'xxii-recording-folder': CustomEvent<null>;
  }
}

export {};
