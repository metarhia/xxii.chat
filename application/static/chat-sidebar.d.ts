interface SidebarItem {
  id: string;
  chat: string;
  name: string;
  time: string;
  active: boolean;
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

interface SidebarFolder {
  id: string;
  kind: 'folder';
  name: string;
  icon: string;
  open: boolean;
  unread: number;
  children: (SidebarContact | SidebarChannel | SidebarFolder)[];
}

interface SidebarView {
  feed: SidebarChannel[];
  chat: SidebarChannel[];
  folders: SidebarFolder[];
  naming: { id: string; parent: string; text: string } | null;
}

type SidebarNameAction =
  | { action: 'input'; value: string }
  | { action: 'commit' | 'cancel' };

interface ChatSidebar extends HTMLElement {
  readonly profile: HTMLElement;
  readonly settingsNav: HTMLElement;
  paintContacts(items: SidebarContact[]): void;
  paintChannels(view: SidebarView): void;
  step(direction: number): { peer: string } | { id: string } | null;
  focusNaming(wasFocused: boolean): boolean;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-chat-sidebar': ChatSidebar;
  }

  interface HTMLElementEventMap {
    'xxii-sidebar-create': CustomEvent<{
      kind: 'chat' | 'feed' | 'folder';
      value: string;
    }>;
    'xxii-sidebar-name': CustomEvent<SidebarNameAction>;
    'xxii-sidebar-invite': Event;
    'xxii-sidebar-collections': Event;
  }
}

export {};
