interface RecordingDownload {
  href?: string;
}

interface RecordingItemModel {
  id: string;
  title: string;
  size?: number;
  meta: string;
  source: string;
  duration: string;
  showDuration: boolean;
  badge: string;
  badgeTitle: string;
  playLabel: string;
  posterUrl: string;
  canPlay: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canAttach: boolean;
  download?: RecordingDownload;
}

interface RecordingAction {
  id: string;
  action: 'play' | 'edit' | 'poster' | 'delete' | 'more';
}

interface RecordingPoint {
  id: string;
  x: number;
  y: number;
}

interface RecordingRename {
  id: string;
  title: string;
}

interface RecordingsLibrary extends HTMLElement {
  readonly list: HTMLUListElement;
  readonly storage: HTMLElement;
  readonly status: HTMLElement;
  readonly repairStatus: HTMLElement;
  readonly player: HTMLVideoElement;
  readonly selectedRows: HTMLElement[];
  readonly selection: string[];
  row(id: string): HTMLElement | null;
  replaceItems(rows: HTMLElement[]): void;
  select(ids: string[]): HTMLElement | null;
  createItem(model: RecordingItemModel): HTMLElement;
  paint(row: HTMLElement, model: RecordingItemModel): void;
  setDownload(row: HTMLElement, download?: RecordingDownload): void;
  beginRename(row: HTMLElement, title: string): void;
  focusRename(row: HTMLElement): void;
  finishRename(row: HTMLElement): void;
  enableGestures(): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-recordings-library': RecordingsLibrary;
  }

  interface HTMLElementEventMap {
    'xxii-recording-action': CustomEvent<RecordingAction>;
    'xxii-recording-rename': CustomEvent<RecordingRename>;
    'xxii-recording-menu': CustomEvent<RecordingPoint>;
    'xxii-recording-hold': CustomEvent<RecordingPoint>;
    'xxii-recordings-selection-action': CustomEvent<'attach' | 'delete'>;
  }
}

export {};
