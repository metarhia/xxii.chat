import type { IdentityService } from './identity.js';
import type { AccountState } from './account-list.js';
import type { ListAccountsCache } from './list-accounts.js';
import type {
  ConversationItem,
  ProtectedTransport,
} from './protected-relay.js';
import type { Home } from './node-home.js';
import type { ContactNodes, NodeOptions } from './contact-nodes.js';
import type { Storage } from 'globalstorage';

type DirectState =
  'off' | 'starting' | 'ready' | 'unavailable' | 'no-access' | 'failed';

type ConversationState = 'incoming' | 'requested' | 'open' | 'removed';

interface ConversationView {
  conversation: string;
  /** The chat `direct:<conversation>` of the worker unit `chat`. */
  chat: string;
  peer: string;
  state: ConversationState;
  pending?: boolean;
  sent: boolean;
  blocked: boolean;
  foreign: boolean;
  keyChanged: boolean;
}

interface DirectView {
  state: DirectState;
  code: string;
  userId?: string;
  deviceId?: string;
  conversations?: ConversationView[];
  last?: string;
}

interface Target {
  conversation?: string;
  peer?: string;
  expected?: { userId: string; deviceId: string };
}

interface Issued {
  hash: string;
  expires: number;
}

interface DirectApi {
  state(): Promise<DirectView>;
  list(): Promise<ConversationView[]>;
  invite(args?: Target): Promise<Issued & { link: string }>;
  invitations(args?: Target): Promise<Issued[]>;
  inspect(args: Target & { link: string }): Promise<{
    peer: string;
    endpoint: string;
    expires: number;
  }>;
  withdraw(args: Target & { hash: string }): Promise<{ hash: string }>;
  request(
    args: Target & ({ peer: string } | { link: string }),
  ): Promise<ConversationView>;
  cancel(args: Target): Promise<{ conversation: string }>;
  remove(args: Target): Promise<ConversationView>;
  accept(args: Target): Promise<ConversationView>;
  decline(args: Target): Promise<{ conversation: string }>;
  block(args: Target): Promise<ConversationView>;
  unblock(args: Target): Promise<ConversationView>;
}

/** Digests of the request, acceptance and present policy, `''` for none. */
interface Pair {
  request: string;
  accept: string;
  policy: string;
}

interface DirectServiceOptions {
  identity: Pick<
    IdentityService,
    'start' | 'snapshot' | 'use' | 'useAccount'
  > & {
    api: {
      identity(): Promise<{ userId: string; deviceId: string }>;
    };
  };
  storage: Storage;
  home(userId: string, deviceId: string): Promise<Home | null>;
  readList(userId: string): Promise<{ state: AccountState; texts: string[] }>;
  session?(): string;
  signal?: AbortSignal;
  connect: NodeOptions['connect'];
  createNodes?(options: NodeOptions): ContactNodes;
  /** Lists of other accounts, read through the node. */
  accounts?: Pick<ListAccountsCache, 'check' | 'hint'> | null;
  /** The account's blocked contacts of the personal records. */
  isBlocked?: (peer: string, userId: string) => boolean;
  /** The blocked contacts are read: a renewed request may be answered. */
  blocksReady?: () => boolean;
  /** False while the block record of the contact is read. */
  isBlockKnown?: (peer: string, userId: string) => boolean;
  /** An open chat was blocked or unblocked: its outbox and links follow. */
  onBlocked?: (chat: string, peer: string) => Promise<unknown>;
  /** The pair own devices vouch for in the personal `direct-pairs`. */
  readPair?: (userId: string, conversation: string) => Promise<Pair | null>;
  /** Vouches for a pair verified while its signers were in force. */
  writePair?: (
    userId: string,
    conversation: string,
    pair: Pair | null,
  ) => Promise<unknown>;
  broadcast?: (name: string, data: unknown) => void;
  report?: (error: Error) => void;
  transport?:
    | (Omit<ProtectedTransport, 'request' | 'conversations'> & {
        conversations(args: { after: number }): Promise<{
          items: ConversationItem[];
          total: number;
        }>;
        invite(args: { hash: string }): Promise<{ expires: number }>;
        withdraw(args: { hash: string }): Promise<true>;
        policy(args: { text: string }): Promise<{ revision: number }>;
        request(args: {
          text: string;
          local?: string;
          token?: string;
          hash?: string;
        }): Promise<{ status: string }>;
      })
    | null;
}

interface DirectService {
  isLocal(chat: string, author: string): boolean;
  remote(chat: string): string;
  serving(served: boolean, userId?: string): Promise<void>;
  api: DirectApi;
  nodes: Pick<ContactNodes, 'call' | 'upload' | 'state' | 'close'>;
  start(): Promise<void>;
  stop(): Promise<void>;
  restart(): Promise<void>;
  membershipChanged(): Promise<void>;
  blocksChanged(): Promise<void>;
  /** The personal `direct-pairs` changed or became readable. */
  pairsChanged(): Promise<void>;
  reconnected(): Promise<number>;
  syncConversations(): Promise<number>;
  state(): DirectView;
  /** Own account list, or a contact's: for `verifyEntry` and the mesh. */
  resolve(userId: string): Promise<AccountState | null>;
  /** The other account of an open direct chat. */
  peerMembers(chat: string): Promise<AccountState | null>;
  /** `blocked` for a chat that is not open. */
  has(chat: string): boolean;
  mode(chat: string): 'open' | 'limited' | 'blocked';
  /**
   * `chat/blocked` when the contact of a known conversation of this
   * direct chat is blocked, `keys/none` while that is read, else `''`.
   */
  blockOfChat(chat: string): '' | 'chat/blocked' | 'keys/none';
  /** The open direct chats. */
  closedChats(): Promise<string[]>;
  /** Not a contact, or blocked. */
  isPeerBlocked(userId: string): Promise<boolean>;
}

declare function createDirectService(
  options: DirectServiceOptions,
): DirectService;

export {
  DirectState,
  ConversationState,
  ConversationView,
  DirectView,
  DirectApi,
  DirectServiceOptions,
  DirectService,
  createDirectService,
};
