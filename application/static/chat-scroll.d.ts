interface ChatScroll extends HTMLElement {
  readonly hasOlder: boolean;
  readonly hasNewer: boolean;
  set hasBack(value: boolean);
  paintPaging(paging: { older: boolean; newer: boolean; label: string }): void;
  paintJump(visible: boolean, count: number): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-chat-scroll': ChatScroll;
  }

  interface HTMLElementEventMap {
    'xxii-chat-scroll-action': CustomEvent<
      'older' | 'newer' | 'latest' | 'back'
    >;
  }
}

export {};
