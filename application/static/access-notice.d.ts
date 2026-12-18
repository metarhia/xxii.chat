interface AccessNotice extends HTMLElement {
  paint(state: string): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-access-notice': AccessNotice;
  }

  interface HTMLElementEventMap {
    'xxii-access-open': CustomEvent<undefined>;
  }
}

export type { AccessNotice };
