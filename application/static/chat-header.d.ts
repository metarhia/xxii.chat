interface ChatHeaderView {
  chat: string;
  title: string;
  info: string;
  article: boolean;
  editable: boolean;
  replies: number;
  pinned: boolean;
  /** Following an open chat; null where it does not apply. */
  follow: boolean | null;
  call: { count: number | null; hidden: boolean };
}

interface CaptureButtonView {
  hidden: boolean;
  active: boolean;
  disabled: boolean;
  title: string;
}

type ChatHeaderAction =
  | {
      action: 'save-topic' | 'filter';
      value: string;
    }
  | {
      action:
        | 'sidebar'
        | 'back'
        | 'mine'
        | 'call'
        | 'capture'
        | 'search'
        | 'pins'
        | 'members'
        | 'pin-chat'
        | 'shared-media'
        | 'follow'
        | 'edit-topic'
        | 'close-topic'
        | 'close-search';
      value?: HTMLElement;
    };

interface ChatHeader extends HTMLElement {
  searching: boolean;
  readonly searchFocused: boolean;
  readonly editingTopic: boolean;
  set topic(value: string | null);
  set panel(value: string);
  focusSearch(): void;
  paint(view: ChatHeaderView): void;
  paintCapture(view: CaptureButtonView): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-chat-header': ChatHeader;
  }

  interface HTMLElementEventMap {
    'xxii-chat-header-action': CustomEvent<ChatHeaderAction>;
  }
}

export {};
