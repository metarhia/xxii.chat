interface CallStatus extends HTMLElement {
  readonly region: HTMLElement | null;
  announce(text: string): void;
  paintToast(text: string, hidden: boolean): void;
  hideToast(): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-call-status': CallStatus;
  }
}

export {};
