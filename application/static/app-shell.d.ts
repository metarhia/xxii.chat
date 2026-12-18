type ShellTag<Name extends keyof HTMLElementTagNameMap> =
  HTMLElementTagNameMap[Name];

interface AppShell extends HTMLElement {
  readonly sidebar: ShellTag<'xxii-chat-sidebar'>;
  readonly settings: ShellTag<'xxii-settings'>;
  readonly recordings: ShellTag<'xxii-recordings-screen'>;
  readonly collections: ShellTag<'xxii-collections-screen'>;
  readonly dashboard: ShellTag<'xxii-dashboard'>;
  readonly panel: ShellTag<'xxii-chat-panel'>;
  readonly chat: HTMLElement;
  readonly header: ShellTag<'xxii-chat-header'>;
  readonly composer: ShellTag<'xxii-chat-composer'>;
  readonly timeline: ShellTag<'xxii-chat-timeline'>;
  readonly scroll: ShellTag<'xxii-chat-scroll'>;
  readonly thread: ShellTag<'xxii-thread-bar'>;
  readonly pick: ShellTag<'xxii-pick-bar'>;
  readonly request: ShellTag<'xxii-contact-request'>;
  readonly access: ShellTag<'xxii-access-notice'>;
  readonly recovery: ShellTag<'xxii-recovery-notice'>;
  readonly palette: ShellTag<'xxii-emoji-palette'>;
  readonly menu: ShellTag<'xxii-menu'>;
  readonly navMenu: ShellTag<'xxii-menu'>;
  readonly switcher: ShellTag<'xxii-switcher'>;
  readonly lightbox: ShellTag<'xxii-lightbox'>;
  readonly toast: ShellTag<'xxii-toast'>;
  readonly callStatus: ShellTag<'xxii-call-status'>;
  readonly backdrop: HTMLElement;
  readonly viewName: string;
  menuOpen: boolean;
  setView(name: string): void;
  setPanel(name: string): void;
  setCall(mode: string): void;
  setSide(name: string): void;
  setSidebarHidden(hidden: boolean): void;
  toggleSidebarHidden(): boolean;
  dockChat(side: HTMLElement): void;
  releaseChat(host: HTMLElement): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-app': AppShell;
  }
}

export {};
