interface CollectionsScreen extends HTMLElement {
  show(
    title: string,
    build: (body: HTMLElement, footer: HTMLElement) => void | (() => void),
  ): void;
  clear(): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-collections-screen': CollectionsScreen;
  }

  interface HTMLElementEventMap {
    'xxii-collections-sidebar': Event;
    'xxii-collections-close': Event;
  }
}

export {};
