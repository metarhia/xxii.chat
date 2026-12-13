interface Toast extends HTMLElement {
  set undo(text: string | null);
  pin(text: string): void;
  unpin(): void;
  show(
    message: string,
    type: string,
    timeout: number,
    region?: HTMLElement | null,
  ): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-toast': Toast;
  }

  interface HTMLElementEventMap {
    'xxii-toast-undo': CustomEvent<null>;
    'xxii-toast-dismiss': CustomEvent<null>;
  }
}

export {};
