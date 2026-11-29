import type { Attachment, TranscriptControls } from './chat-timeline.js';

interface ComposerControls {
  form: HTMLFormElement;
  input: HTMLTextAreaElement;
  media: HTMLElement;
  speechInput: HTMLButtonElement;
  speechOutput: HTMLButtonElement;
  dictationStatus: HTMLElement;
  voiceBtn: HTMLButtonElement;
  videoNoteBtn: HTMLButtonElement;
  mentionBtn: HTMLButtonElement;
  emojiBtn: HTMLButtonElement;
  info: HTMLElement;
  files: HTMLInputElement;
  pendingList: HTMLElement;
  replyBar: HTMLElement;
  replyTarget: HTMLButtonElement;
  replyPrefix: HTMLElement;
  replyAuthor: HTMLElement;
  replyText: HTMLElement;
  replyWithQuote: HTMLElement;
}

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
}

type ComposerAction =
  | { action: 'files'; value: FileList }
  | { action: 'remove-file' | 'voice-format'; value: number }
  | { action: 'retry-voice'; value: { file: File; language: string } }
  | { action: 'read'; value: string }
  | {
      action:
        | 'reply'
        | 'cancel-reply'
        | 'emoji'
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
  readonly controls: ComposerControls;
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
