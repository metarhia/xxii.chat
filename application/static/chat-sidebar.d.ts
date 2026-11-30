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

interface ChatSidebar extends HTMLElement {
  readonly profile: HTMLElement;
  readonly settingsNav: HTMLElement;
  paintCollections(items: SidebarCollection[]): void;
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
    'xxii-sidebar-create': CustomEvent<{
      kind: 'chat' | 'feed';
      value: string;
    }>;
    'xxii-sidebar-invite': Event;
    'xxii-sidebar-collection': CustomEvent<string>;
  }
}

export {};
