interface VideoShareDialog extends HTMLElement {
  open(): void;
  close(): void;
  showLink(url: string): void;
  hideProgress(): void;
  set status(text: string);
  set progress(value: number);
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-video-share': VideoShareDialog;
  }

  interface HTMLElementEventMap {
    'xxii-video-share-close': CustomEvent;
    'xxii-video-share-stop': CustomEvent;
  }
}

export {};
