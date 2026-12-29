import type {
  EntryHeader,
  EntryType,
  MemberRole,
  MembersBody,
} from './chat-entry.js';
import type { ChatState } from './chat-lists.js';

/** What the state takes from its target entry. */
interface TargetInfo {
  seq: number;
  type: EntryType;
  userId: string;
  /** Period of the target entry, ms; null until it is appended. */
  period: number | null;
  blobs: string[];
}

declare module './chat-lists.js' {
  interface ChatState {
    ends?: number[];
  }
}

type SignedOrder = Pick<EntryHeader, 'seen' | 'opId'>;

interface Choice extends SignedOrder {
  seq: number;
  pinned?: boolean;
  /** Signed time of a pin or unpin, bounded by `boundedTime`. */
  at?: number;
}

/** A state with the fields that are not sent. */
interface FullState extends ChatState, Omit<TargetInfo, 'seq'> {
  order?: Record<string, Record<string, Choice>>;
  endId?: string;
  /** Shown as deleted, but the content is not erased: see `isErasing`. */
  kept: boolean;
}

/** A change entry with what the roster says of its author. */
interface ChangeInfo extends Pick<EntryHeader, 'type' | 'userId'> {
  /**
   * For `delete` in an ordinary group: whether the roster gives its
   * account the role of owner or admin at its position; null where the
   * roster does not reach that position or the chat has none.
   */
  leads?: boolean | null;
}

interface Applied {
  changed: boolean;
  /** Replaced reaction or vote to index separately, even on late arrival. */
  past?: number;
  /** Positions a `delete` marks for erasure or a `restore` takes back. */
  positions: number[];
}

interface GroupRoles {
  /** Current roles of the author and of each account the entry names. */
  roles: Map<string, MemberRole>;
  /**
   * Number of owners, 0 before the first `members` entry; a count capped
   * above the number of owners the entry takes away is enough.
   */
  owners: number;
}

interface MembersCheck {
  /** `''`, `entry/role`, `entry/member` or `entry/owner`. */
  code: string;
  /** Owners after the entry. */
  owners: number;
}

declare const STATE_FIELDS: (keyof ChatState)[];

declare function blankState(target: string, info: TargetInfo): FullState;
/** Positions of the target and its changes below `below`. */
declare function positionsOf(state: FullState, below: number): number[];
/** Positions the state names, 0 included. */
declare function namedOf(state: ChatState): number[];
declare function isNewer(state: ChatState, seq: number): boolean;
declare function later(next: SignedOrder, current?: SignedOrder): boolean;
/**
 * A signed time, ms, no later than five minutes after `period`, or after
 * `now` when the entry has no period yet.
 */
declare function boundedTime(at: number, period?: number, now?: number): number;
/**
 * Applies `edit`, `delete`, `restore`, `react`, `vote`, `pin`, `unpin` or
 * `end` at `seq` to the state of its target, in any order of arrival.
 * Other types change nothing.
 */
declare function applyEntry(
  state: FullState,
  header: Pick<EntryHeader, 'type' | 'userId'> &
    Partial<Pick<EntryHeader, 'scope' | 'seen' | 'opId'>> & { at?: number },
  seq: number,
): Applied;
/**
 * Who may change a target, for a reader that does not trust the node:
 * `edit` and `end` only its author, `restore` only the deleting account,
 * `delete` of another account's entry only in public chats, feeds,
 * comments and ordinary groups, and not when `leads` is false. `null`
 * while the target's author, or for `restore` the deletion, is not known
 * yet: check again when it is.
 */
declare function changeAllowed(
  chat: { kind: string; mode: string },
  state: Pick<FullState, 'userId' | 'deleted' | 'deletedBy'>,
  header: ChangeInfo,
): boolean | null;
/**
 * Whether an allowed `delete` erases the content on this device: by the
 * target's author, or with `leads` true. Others are shown as deleted.
 */
declare function isErasing(
  state: Pick<FullState, 'userId'>,
  header: ChangeInfo,
): boolean;
/**
 * Rules of roles for a `members` entry by `author`; `prior` is checked by
 * the caller against the newest `members` position.
 */
declare function membersRule(
  group: GroupRoles,
  author: string,
  body: MembersBody,
): MembersCheck;

export {
  GroupRoles,
  MembersCheck,
  ChangeInfo,
  TargetInfo,
  FullState,
  Applied,
  STATE_FIELDS,
  blankState,
  positionsOf,
  namedOf,
  isNewer,
  later,
  boundedTime,
  applyEntry,
  changeAllowed,
  isErasing,
  membersRule,
};
