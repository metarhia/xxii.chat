import type { ChatSession } from './chat-lists.js';
import type { ChatHeadsOptions, LocalHead } from './chat-heads.js';

/** What the worker knows of acceptance and contacts. */
interface ChatRequestsHooks {
  /** `since` of the group in `accepted-groups`, 0 when not accepted. */
  acceptedOf(chat: string): Promise<number>;
  /** An open direct chat with the account, or a kept contact. */
  isContact(userId: string): Promise<boolean>;
  /** How many requests are shown at once; 32. */
  limit?: number;
}

interface ChatRequestsOptions extends ChatRequestsHooks {
  changeHead: ChatHeadsOptions['changeHead'];
  /** The adder from the entry at `since`, `''` when it is not known. */
  learnBy(current: ChatSession, head: LocalHead): Promise<string>;
  /** The entry at `seq` if this device stores it. */
  storedAt(chat: string, seq: number): Promise<unknown | null>;
}

/** The held groups of a session: `current.requests` and `current.shown`. */
interface RequestSession extends ChatSession {
  requests: Map<string, { since: number; about: number }>;
  shown: Set<string>;
}

type RequestState = 'open' | 'request' | 'over';

interface ChatRequests {
  /**
   * R1: `request` for a group of a stranger that was not accepted at its
   * `since`, `over` beyond the limit. A group is held while this is
   * decided; `isReading` lets it go when it is open.
   */
  stateOf(
    current: RequestSession,
    head: LocalHead,
    isReading?: boolean,
  ): Promise<RequestState>;
  /** Held groups are not followed and show no entries. */
  isHeld(current: RequestSession, chat: string): boolean;
  /**
   * A node call about a held group: only `read` of one entry, the one of
   * `since` or of `about`, and own appends.
   */
  isAllowed(current: RequestSession, method: string, args: unknown): boolean;
}

declare function createChatRequests(options: ChatRequestsOptions): ChatRequests;

export {
  ChatRequestsHooks,
  ChatRequestsOptions,
  RequestSession,
  RequestState,
  ChatRequests,
  createChatRequests,
};
