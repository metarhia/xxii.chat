type WatchAction =
  | 'keep'
  | 'remove'
  | 'retry'
  | 'copyTime'
  | 'later'
  | 'playlist'
  | 'lists'
  | 'continue';

interface WatchView extends HTMLElement {
  readonly player: HTMLVideoElement;
  set status(value: string);
  set retryVisible(value: boolean);
  set watchLater(value: boolean);
  set libraryReady(value: boolean);
  set discussionLink(value: string);
  renderProgress(view: {
    name: string;
    status: string;
    busy: boolean;
    complete: boolean;
    started: boolean;
  }): void;
  showPlayer(source: string, transcription: boolean): void;
  renderDetails(details: object): () => void;
  bindTranscription(options: {
    load: () => string;
    language: () => string;
    setLanguage: (language: string) => void;
  }): void;
  enableTimeLink(): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-watch': WatchView;
  }

  interface HTMLElementEventMap {
    'xxii-watch-action': CustomEvent<WatchAction>;
  }
}

export {};
