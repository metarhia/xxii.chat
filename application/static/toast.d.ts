interface Toast extends HTMLElement {
  set undo(text: string | null);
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
  }
}

export {};
