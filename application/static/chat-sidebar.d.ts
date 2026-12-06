interface SidebarItem {
  id: string;
  chat: string;
  name: string;
  time: string;
  active: boolean;
  pinned: boolean;
  unread: number;
  replies: number;
  call: number | null;
}

interface SidebarContact extends SidebarItem {
  kind: 'contact';
  status: string;
  statusLabel: string;
  avatar?: string;
}

interface SidebarChannel extends SidebarItem {
  kind: 'chat' | 'feed';
  icon: string;
}

interface SidebarView {
  feed: SidebarChannel[];
  chat: SidebarChannel[];
}

interface SidebarCollection {
  id: string;
  iconName: string;
  label: string;
}

interface SidebarActivity {
  id: string;
  title: string;
  detail: string;
  progress: number | null;
  canCancel: boolean;
}

interface ChatSidebar extends HTMLElement {
  createChannel:
    | ((kind: 'chat' | 'feed', value: string) => Promise<boolean>)
    | null;
  readonly profile: HTMLElement;
  readonly settingsNav: HTMLElement;
  paintCollections(items: SidebarCollection[]): void;
  paintBrand(context?: string): void;
  paintActivity(items: SidebarActivity[]): void;
  setCollection(id: string): void;
  paintContacts(items: SidebarContact[]): void;
  paintChannels(view: SidebarView): void;
  step(direction: number): { peer: string } | { id: string } | null;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-chat-sidebar': ChatSidebar;
  }

  interface HTMLElementEventMap {
    'xxii-sidebar-invite': Event;
    'xxii-sidebar-collection': CustomEvent<string>;
    'xxii-sidebar-hosted': CustomEvent<'chat' | 'feed'>;
    'xxii-sidebar-cancel': CustomEvent<string>;
  }
}

export {};
