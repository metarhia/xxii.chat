interface PanelMessage {
  id: string;
  nick: string;
  timestamp: number;
  title?: string;
  content?: string;
}

interface PanelMember {
  avatar?: string;
  peer?: string;
  status: string;
  nick: string;
  state: string;
}

interface PanelPin {
  id: string;
  isUnpin: boolean;
}

interface ChatPanel extends HTMLElement {
  heading: string;
  readonly capturePanel: HTMLElementTagNameMap['xxii-capture-panel'];
  focusClose(): void;
  paintPins(messages: PanelMessage[]): void;
  paintMembers(members: PanelMember[]): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-chat-panel': ChatPanel;
  }

  interface HTMLElementEventMap {
    'xxii-panel-close': Event;
    'xxii-panel-member': CustomEvent<string>;
    'xxii-panel-pin': CustomEvent<PanelPin>;
  }
}

export {};
