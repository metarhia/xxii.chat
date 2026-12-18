import type {
  ChatListsEvents,
  ChatListsUnit,
  ChatSummary,
} from './chat-lists.js';
import type { ChatWriters } from './chat-entry.js';
import type { ChatWindow, WindowRecord } from './chat-window.js';
import type { SidebarChannel, SidebarGroup } from './chat-sidebar.js';

/** How people see a chat: one kind inside, three names outside. */
type ChatKind = 'chat' | 'group' | 'feed';

/**
 * `invited`: added by somebody else, until the membership since `since` is
 * accepted in the personal collection `accepted-groups`. Once contacts,
 * blocked people and that collection are loaded, each membership is
 * decided once a session: added by a contact who is not blocked, it is
 * accepted without asking. `reader`: no composer. `removed`: writing is
 * over, the copy stays until it is deleted.
 */
type GroupState = '' | 'invited' | 'reader' | 'removed';

interface GroupContact {
  peer: string;
  nick: string;
}

/** What the groups need from the application of the tab. */
interface GroupsHost {
  api: { chat: ChatListsUnit };
  metacom: unknown;
  userId: string;
  chat: string;
  summaries: Map<string, ChatSummary>;
  personal: {
    subscribe(id: string, listener: (items: unknown[]) => void): unknown;
    write(id: string, action: object): boolean;
    /** A stored item, null when absent, undefined until the worker knows. */
    lookup(id: string, key: string): { on?: boolean } | null | undefined;
    scope(): string;
  };
  /** Direct chats by conversation; an open one makes a contact. */
  directList: Map<string, { state: string }>;
  unread: Map<string, number>;
  canUsePersonal(): boolean;
  /** Direct chats of the account are loaded, so contacts are known. */
  contactsLoaded(): boolean;
  logger: { log(...items: unknown[]): void };
  showNotification(text: string, type?: string): void;
  report(error: unknown): void;
  render(): void;
  scheduleRender(): void;
  selectChat(chat: string): void;
  showPanel(name: string): void;
  /** The first chat, group or feed of the sidebar other than `except`. */
  homeChat(except?: string): string;
  loadedWindow(chat: string): ChatWindow | null;
  isHiddenChat(chat: string): boolean;
  /** Personal state changed: recount what depends on it and repaint. */
  personalChanged(): void;
  /** Recount the unread chats after a change of what is shown. */
  countUnread(): void;
  personName(userId: string): string;
  lastTime(chat: string): number;
  unreadOf(chat: string): number;
  navRow(
    chat: string,
    id: string,
    kind: string,
    name: string,
    time: string,
  ): Omit<SidebarGroup, 'kind' | 'image'>;
}

interface GroupEntry {
  id: string;
  kind: ChatKind;
  icon: string;
  label: string;
  unread: number;
  time: number;
  hidden: boolean;
  /** The account may not write: a reader, removed, or a request. */
  locked: boolean;
}

/**
 * Chats, groups and feeds in the tab: the sidebar rows, the dialog that
 * founds them, following open chats, the members in the panel and the
 * refusals of `members` and `about`. The members are read from the node in
 * pages of 256 while the panel is open and kept only for it.
 */
declare class ChatGroups {
  constructor(app: GroupsHost);
  summaryOf(chat: string): ChatSummary | null;
  /** The `target` of a new `about`, read when its editor opens. */
  priorOf(chat: string): string;
  roleOf(chat: string): ChatSummary['role'];
  /** `all` until the founding is verified. */
  writersOf(chat: string): ChatWriters;
  /** `''` outside chats, groups and feeds. */
  shownOf(chat: string): ChatKind | '';
  /** In the personal collection `subscriptions`. */
  isFollowing(chat: string): boolean;
  /** Followed without a role: hiding it stops following. */
  isOnlyFollowed(chat: string): boolean;
  follow(chat: string, name: string): void;
  unfollow(chat: string): void;
  /**
   * A group with a summary that is not concealed, or an open chat that is
   * followed or where the account has a role.
   */
  isShown(chat: string): boolean;
  isRequest(chat: string): boolean;
  /**
   * A request from a blocked person, or any request before contacts,
   * blocked people and accepted groups are loaded: no row, entry or count.
   */
  isConcealed(chat: string): boolean;
  /** Owners and admins change the description. */
  mayDescribe(chat: string): boolean;
  /** Owners and admins of an open or ordinary chat delete others' messages. */
  mayModerate(chat: string): boolean;
  stateOf(chat: string): GroupState;
  /** "Added by" for a request, otherwise `''`. */
  detailOf(chat: string): string;
  /** True outside chats; in a feed only owners and admins. */
  canWrite(chat: string): boolean;
  /** A reader joins a running call and starts none. */
  canCall(chat: string, isLive: boolean): boolean;
  nameOf(chat: string): string;
  /** `''` for a request: it comes from a stranger. */
  descriptionOf(chat: string): string;
  /** `''` for a request: it comes from a stranger. */
  pictureOf(chat: string): string;
  /** The shown chats, groups and feeds, as they are listed. */
  listed(): string[];
  /** Sidebar rows by kind, newest activity first. */
  rows(): {
    chat: SidebarChannel[];
    group: SidebarGroup[];
    feed: SidebarChannel[];
  };
  entries(): GroupEntry[];
  /** `accept`, `leave` or `delete` from the bar above the composer. */
  act(chat: string, action: string): void;
  accept(chat: string): void;
  /**
   * After summaries, contacts or personal records change: accepts groups
   * added by contacts, and removes from the device a group left from a
   * request once the node has the leaving (`xxii:leaving-groups:<user>`).
   */
  settle(): void;
  /**
   * Asks the two questions and founds the chat with `chat.found`. An open
   * one is followed. Returns its scope, `''` when cancelled or refused.
   */
  create(kind?: ChatKind): Promise<string>;
  editAbout(chat: string): Promise<void>;
  describe(chat: string, description: string, prior: string): Promise<void>;
  add(chat: string, userId: string, role: string): Promise<void> | void;
  setRole(chat: string, userId: string, role: string): Promise<void>;
  remove(chat: string, member: { userId: string }, name: string): Promise<void>;
  leave(chat: string): Promise<void>;
  /**
   * Asks, then removes the copy with `chat.forget`. Leaving a request
   * removes it without asking once the role is null, also after a reload.
   */
  forget(chat: string): Promise<void>;
  /**
   * Shows and cancels refused changes; retries a `members` entry once on
   * `entry/prior`. An `about` refused so stays: the notification names who
   * changed it meanwhile and shows both texts.
   */
  changed(event: ChatListsEvents['chat/changed']): void;
  loaded(opened: ChatWindow): void;
  /** Drops the members of the panel, to read them again. */
  reset(): void;
  paint(host: HTMLElement, chat: string, contacts: GroupContact[]): void;
}

/** A chat, group or feed: `chat:<mode>:<id>`, not its comments. */
declare function isListed(chat: string): boolean;
/** Direct chats and closed groups. */
declare function isClosed(scope: string): boolean;
/** Who can read the chat, in words; `''` for an unknown scope. */
declare function modeText(scope: string, writers?: ChatWriters): string;
/**
 * A note's text, the note for entries from before joining, or `''`. `word`
 * names the chat: group by default.
 */
declare function timelineNote(
  record: WindowRecord & { kind?: string },
  nameOf: (userId: string) => string,
  word?: string,
): string;
declare function isEarly(record: WindowRecord): boolean;

export {
  ChatKind,
  GroupState,
  GroupContact,
  GroupsHost,
  GroupEntry,
  ChatGroups,
  isListed,
  isClosed,
  modeText,
  timelineNote,
  isEarly,
};
