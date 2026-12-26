export interface Attachment {
  id: string;
  /** The file's `blob` in its entry; with `scope` it names the file. */
  blob: string;
  scope: string;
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
  deleted?: number;
  status?: 'confirmed' | 'pending' | 'failed' | 'unconfirmed';
  delivered?: boolean;
  unreadable?: boolean;
}

interface TimelineDetails {
  delivery: string;
  /** The note about a deletion by somebody else than the author. */
  deletion?: string;
  deletable: boolean;
  restorable: boolean;
  cancellable?: boolean;
  isArticle: boolean;
  threadRoot: string;
  replyCount: number;
  quote: { id: string; nick: string; text: string } | null;
  files: Attachment[];
  reactions: {
    reaction: string;
    count: number;
    mine: boolean;
    /** The other people who reacted. */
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
  loadFile(file: Attachment, signal?: AbortSignal): Promise<Blob | undefined>;
  saveVideo(id: string): void;
  transcriptOf(
    file: Attachment,
    load: LoadAttachment,
  ): TranscriptControls | null;
  createNote(
    file: Attachment,
    load: LoadAttachment,
    actions: {
      save?: () => void;
      menu?: HTMLButtonElement | null;
      transcript: TranscriptControls | null;
    },
  ): HTMLElement;
  imageSource(file: Attachment): string;
  fileState(blob: string): string;
  /** The name of the account, marked when another account shares it. */
  authorName(author: string, nick?: string): string;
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
  item(id: string): HTMLElement | null;
  kind(node: HTMLElement): '' | 'message' | 'post' | 'article';
  entries(): HTMLElement[];
  focusEntry(node: HTMLElement, scroll?: boolean): void;
  voteFocus(node: EventTarget | null): { id: string; choice: string } | null;
  focusVote(id: string, choice: string): boolean;
  markFound(node: HTMLElement): void;
  clearFound(): void;
  divider(): HTMLElement | null;
  messageIds(): string[];
  paintPicked(ids: Set<string> | null): void;
  readControl(id: string): HTMLButtonElement | null;
  reloadImages(blob: string): void;
  paintSending(
    record: TimelineRecord,
    details: Pick<TimelineDetails, 'delivery' | 'restorable' | 'cancellable'>,
  ): void;
  paintFile(blob: string, text: string): void;
  heading(index: number | string): HTMLElement | null;
  move(current: HTMLElement, delta: number): HTMLElement | 'older' | 'composer';
  lastEntry(): HTMLElement | null;
  aim(node?: HTMLElement | null): void;
  createCallCard(view: {
    id: string;
    label: string;
    action: { action: string; label: string } | null;
    watch: { label: string; ids: string } | null;
  }): HTMLElement;
  createRecordingCard(view: {
    id: string;
    label: string;
    action?: { action: string; label: string } | null;
    watch: { label: string; ids: string } | null;
  }): HTMLElement;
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
