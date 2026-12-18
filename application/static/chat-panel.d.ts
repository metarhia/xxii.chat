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
  /** Who can read the chat, in words, above the members. */
  mode: string;
  /** The group's members in place of the people of the chat. */
  group: boolean;
  readonly groupView: HTMLElement;
  readonly capturePanel: HTMLElementTagNameMap['xxii-capture-panel'];
  focusClose(): void;
  /** With `hasMore`, a button asks for the next page of pins. */
  paintPins(messages: PanelMessage[], hasMore?: boolean): void;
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
    'xxii-panel-more-pins': Event;
  }
}

export {};
