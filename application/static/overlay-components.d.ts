interface LightboxFile {
  id: string;
  name: string;
  checksum?: string;
  mime?: string;
}

interface LightboxElement extends HTMLElement {
  readonly isOpen: boolean;
  readonly file: LightboxFile | null;
  loadImage: (file: LightboxFile) => Promise<string> | string;
  open(files: LightboxFile[], index: number): void;
  step(delta: number): void;
  close(): void;
}

interface SwitchEntry {
  label: string;
  icon?: string;
  iconName?: string;
  kind?: string;
  id?: string;
  peer?: string;
  command?: string;
  unread?: number;
  time?: number;
  hidden?: boolean;
  /** A group where the account does not write: not a forward target. */
  locked?: boolean;
  searchOnly?: boolean;
}

interface SwitcherElement extends HTMLElement {
  readonly isOpen: boolean;
  open(entries: SwitchEntry[], placeholder?: string): void;
  close(): void;
}

interface MenuController {
  readonly isOpen: boolean;
  readonly isLifted: boolean;
  readonly isModal: boolean;
  readonly hasFocusedItem: boolean;
  readonly target: string;
  open(options: object): void;
  close(): void;
  focus(): void;
}

interface MenuElement extends HTMLElement {
  configure(options: {
    backdrop: HTMLElement;
    layers: {
      push(name: string): void;
      pop(name: string): void;
    };
  }): MenuController;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-lightbox': LightboxElement;
    'xxii-switcher': SwitcherElement;
    'xxii-menu': MenuElement;
  }

  interface HTMLElementEventMap {
    'xxii-lightbox-close': Event;
    'xxii-lightbox-download': CustomEvent<LightboxFile>;
    'xxii-switcher-select': CustomEvent<SwitchEntry>;
  }
}

export {};
