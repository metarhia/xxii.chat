interface ChatScroll extends HTMLElement {
  hasOlder: boolean;
  set hasBack(value: boolean);
  paintJump(visible: boolean, count: number): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-chat-scroll': ChatScroll;
  }

  interface HTMLElementEventMap {
    'xxii-chat-scroll-action': CustomEvent<'older' | 'latest' | 'back'>;
  }
}

export {};
