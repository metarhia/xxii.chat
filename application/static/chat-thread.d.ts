interface ThreadBar extends HTMLElement {
  paint(isOpen: boolean, ids: string[], chosen: string): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-thread-bar': ThreadBar;
  }

  interface HTMLElementEventMap {
    'xxii-thread-close': CustomEvent<null>;
    'xxii-thread-step': CustomEvent<-1 | 1>;
  }
}

export {};
