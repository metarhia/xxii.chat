export interface Attachment {
  id: string;
  checksum: string;
  mime: string;
  name: string;
  size: number;
  width?: number;
  height?: number;
  presentation?: 'voice' | 'circle';
  waveform?: number[];
}

export interface TranscriptControls {
  toggle: HTMLButtonElement;
  output: HTMLElement;
}

type LoadAttachment = () => Blob | undefined | Promise<Blob | undefined>;

interface TimelineRecord {
  id: string;
  author: string;
  nick: string;
  timestamp: number;
  content?: string;
  title?: string;
  chat?: string;
  feed?: string;
  edited?: number;
  pinned?: boolean;
  deleted?: boolean;
}

interface TimelineDetails {
  isArticle: boolean;
  threadRoot: string;
  replyCount: number;
  quote: { id: string; nick: string; text: string } | null;
  files: Attachment[];
  reactions: {
    reaction: string;
    count: number;
    mine: boolean;
    names: string[];
  }[];
  votes: unknown[];
  isContinued: boolean;
  isThreadContinued: boolean;
}

interface TimelinePart {
  key: string;
  section: HTMLElement;
  nodes: Node[];
}

interface TimelineRenderers {
  votingFor(
    record: TimelineRecord,
    blocks: unknown[],
    results: unknown[],
  ): { previous: unknown[]; tasks: Map<string, unknown> };
  paintReading(id: string, control: HTMLButtonElement): void;
  loadFile(file: Attachment): Promise<Blob | undefined>;
  transcriptOf(
    file: Attachment,
    load: LoadAttachment,
  ): TranscriptControls | null;
  createNote(file: Attachment, load: LoadAttachment): HTMLElement;
  imageSource(file: Attachment, node: HTMLElement): string | undefined;
}

interface ChatTimeline extends HTMLElement {
  readonly editorFocused: boolean;
  configure(renderers: TimelineRenderers): void;
  createRecord(
    record: TimelineRecord,
    details: TimelineDetails,
    peer: string,
  ): HTMLElement;
  label(className: string, text: string): HTMLElement;
  day(key: string, timestamp: number, parts: TimelinePart[]): HTMLElement;
  reconcile(parts: TimelinePart[], emptyText: string): void;
  paintSelection(isOpen: boolean, ids: string[], chosen: string): void;
  openEditor(row: HTMLElement, value: string, limit: number): boolean;
  placeEditor(row: HTMLElement | null): boolean;
  closeEditor(): void;
  focusEditor(): void;
}

export function toolIcon(action: string): SVGElement | undefined;

declare global {
  interface HTMLElementTagNameMap {
    'xxii-chat-timeline': ChatTimeline;
  }

  interface HTMLElementEventMap {
    'xxii-edit-save': CustomEvent<string>;
    'xxii-edit-cancel': CustomEvent<null>;
  }
}
