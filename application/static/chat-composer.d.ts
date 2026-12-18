import type { Attachment, TranscriptControls } from './chat-timeline.js';

interface PendingNote {
  mode: 'audio' | 'text';
  data: Pick<Attachment, 'presentation' | 'waveform'>;
  transcript?: string;
  status: string;
  retryLanguage?: boolean;
}

interface PendingRenderers {
  forget(root: HTMLElement): void;
  transcriptOf(file: File, load: () => File): TranscriptControls | null;
  createNote(
    file: Pick<Attachment, 'name' | 'mime' | 'presentation' | 'waveform'>,
    load: () => File,
  ): HTMLElement;
  createVideo(
    file: File,
    circle: boolean,
    transcript: TranscriptControls | null,
  ): HTMLElement;
}

type ComposerAction =
  | { action: 'files'; value: FileList }
  | { action: 'remove-file' | 'voice-format'; value: number }
  | { action: 'retry-voice'; value: { file: File; language: string } }
  | { action: 'read'; value: string }
  | { action: 'emoji'; value: HTMLButtonElement }
  | {
      action:
        | 'reply'
        | 'cancel-reply'
        | 'voice'
        | 'circle'
        | 'mention'
        | 'dictate'
        | 'draft'
        | 'focus'
        | 'submit';
      value?: undefined;
    };

interface ChatComposer extends HTMLElement {
  readonly input: HTMLTextAreaElement;
  readonly mediaHost: HTMLElement;
  readonly readButton: HTMLButtonElement;
  // A second press cancels pending access or stops and attaches the recording.
  noteButton(kind: 'voice' | 'circle'): HTMLButtonElement;
  set unavailable(value: boolean);
  resize(): void;
  paint(view: {
    placeholder: string;
    maxLength: number;
    info: string;
    reply: {
      prefix: string;
      author: string;
      text: string;
      hasQuote: boolean;
    } | null;
  }): void;
  paintDictation(listening: boolean, status: string): void;
  set dictationStatus(text: string);
  acceptsEnter?: (event: KeyboardEvent) => boolean;
  configurePending(renderers: PendingRenderers): void;
  paintPending(files: { file: File; note?: PendingNote }[]): void;
  paintPendingVoice(file: File, note: PendingNote): void;
}

export function bindSendKey(
  input: HTMLTextAreaElement,
  accepts: (event: KeyboardEvent) => boolean,
  submit: () => void,
  signal?: AbortSignal,
): void;

declare global {
  interface HTMLElementTagNameMap {
    'xxii-chat-composer': ChatComposer;
  }

  interface HTMLElementEventMap {
    'xxii-composer-action': CustomEvent<ComposerAction>;
  }
}
