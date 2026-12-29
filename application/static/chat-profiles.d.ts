import type { ChatChanges, ChatChangesOptions } from './chat-changes.js';
import type { ChatSession } from './chat-lists.js';
import type { AuthorPicture, OwnProfile } from './chat-lists.js';
import type { FileService } from './file-service.js';

interface ChatProfilesOptions {
  session(): ChatSession;
  parsedOf: ChatChangesOptions['parsedOf'];
  readState: ChatChanges['readState'];
  broadcast(event: 'chat/profiles', data: unknown): void;
  isOnline(): boolean;
  /** Runs a task, reporting only unexpected errors. */
  quietly<T>(task: Promise<T>): Promise<T | false>;
  /** Asks the node and keeps its entries with their paths in the copy. */
  fetchFound(
    current: ChatSession,
    chat: string,
    method: 'authors',
    args: { chat: string; users: string[] },
  ): Promise<{
    profiles: { userId: string; seq: number }[];
    left: string[];
  }>;
  verifiedAt(current: ChatSession, chat: string, seq: number): Promise<any>;
  openBody(
    current: ChatSession,
    chat: string,
    parsed: any,
    missing: Set<string>,
    seq: number,
  ): Promise<{ picture: AuthorPicture['picture'] } | null>;
  files: Pick<FileService, 'blobOf' | 'copy' | 'claim' | 'release'>;
  ownProfile?(): Promise<OwnProfile | null>;
}

interface ChatProfiles {
  /** Unit `chat.profiles`: the known pictures of the named authors. */
  list(args: {
    chat: string;
    authors: string[];
  }): Promise<{ items: AuthorPicture[] }>;
  /** Entries stored in the copy: newer `profile` ones are told. */
  learn(current: ChatSession, chat: string, entries: any[]): Promise<void>;
  /**
   * Right after an own message is in the outbox: writes the own `profile`
   * when the list lacks it or shows another picture. Runs in the
   * background; the message never waits for it.
   */
  afterOwn(current: ChatSession, chat: string): void;
  forget(current: ChatSession, chat: string): void;
}

declare function createChatProfiles(options: ChatProfilesOptions): ChatProfiles;

export { createChatProfiles };
export type { ChatProfiles, ChatProfilesOptions };
