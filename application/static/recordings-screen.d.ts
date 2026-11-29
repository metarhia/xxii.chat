interface RecordingsScreen extends HTMLElement {
  get isOpen(): boolean;
  set captureBusy(isBusy: boolean);
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-recordings-screen': RecordingsScreen;
  }

  interface HTMLElementEventMap {
    'xxii-recordings-capture': CustomEvent;
    'xxii-recordings-close': CustomEvent;
  }
}

export {};
