interface PickBar extends HTMLElement {
  paint(selection: { count: number; deletable: boolean } | null): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-pick-bar': PickBar;
  }

  interface HTMLElementEventMap {
    'xxii-pick-action': CustomEvent<'copy' | 'forward' | 'delete' | 'close'>;
  }
}

export {};
