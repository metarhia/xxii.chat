interface ProfilePhotoState {
  nick?: string;
  photo?: string;
  personId?: string;
}

interface ProfileState extends ProfilePhotoState {
  link?: string;
  isLeader?: boolean;
  text?: string;
}

interface ProfileRowElement extends HTMLElement {
  paint(state: ProfileState): void;
  countPeers(peers: number): void;
  paintSettings(isOpen: boolean): void;
  paintRecordings(isOpen: boolean, isRecording: boolean): void;
  setVersionBusy(isBusy: boolean): void;
  paintVersion(state: { version: string; next: string }): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-profile-row': ProfileRowElement;
  }

  interface HTMLElementEventMap {
    'xxii-profile-recordings': CustomEvent;
    'xxii-profile-settings': CustomEvent;
    'xxii-profile-version': CustomEvent;
  }
}

export function paintAvatar(
  avatar: HTMLElement,
  photo: string,
  nick: string,
  personId: string,
): void;

export function lineOf(state: {
  link: string;
  isLeader: boolean;
  peers: number;
}): string;
