interface EmojiPalette extends HTMLElement {
  readonly isOpen: boolean;
  open(anchor: HTMLElement): void;
  close(): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-emoji-palette': EmojiPalette;
  }

  interface HTMLElementEventMap {
    'xxii-emoji-pick': CustomEvent<string>;
  }
}

export {};
