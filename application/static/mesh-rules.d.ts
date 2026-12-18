type LinkReason = 'account' | 'direct' | 'group' | 'demand';

interface MeshScope {
  text: string;
  kind: 'account' | 'direct' | 'group';
  users: string[] | null;
}

interface Local {
  userId: string;
  deviceId: string;
}

interface Listed {
  peer: string;
  userId: string;
  nick?: string;
  status?: string;
}

interface Planned {
  scope: string;
  reason: LinkReason;
  userId: string;
}

declare function hasTurn(servers?: RTCIceServer[]): boolean;
declare function canConnect(configuration: RTCConfiguration | null): boolean;

declare const SYNC_TEXT_MAX: number;
declare const LIMITS: {
  own: number;
  accounts: number;
  devices: number;
  group: number;
  demand: number;
};
declare const LINK_LIMIT: number;

/**
 * The scope of a link: `account:<userId>`, a direct chat, or a chat with a
 * roster (`chat:ordinary|closed:<id>`) as `group`.
 */
declare function meshScope(text: unknown): MeshScope | null;
declare function accountScope(userId: string): string;
/**
 * Whether the scope admits a link between the local account and userId;
 * a group only with the `member` record this device verified.
 */
declare function admits(
  scope: string,
  local: { userId: string } | null,
  userId: string,
  member?: { role: string; since: number } | null,
): boolean;
/**
 * Devices to keep a link with, each under its strongest scope: own devices,
 * direct chats on the screen then the recent ones, the groups on the screen
 * with one device per member, then the scopes asked on demand. Members of a
 * group linked for another reason count among its four reached members.
 */
declare function planLinks(input: {
  local: Local;
  screen?: string[];
  recent?: string[];
  demand?: string[];
  lists: Map<string, Listed[]>;
  /** Accounts of each group on the roster this device verified. */
  members?: Map<string, Set<string>>;
  /** Devices linked now: chosen first among equals, so links stay. */
  linked?: Set<string>;
}): Map<string, Planned>;
declare function reasonOf(scope: string, kept: string[]): LinkReason | '';
/** `''` to accept a link, else `mesh/scope` or `mesh/limit`. */
declare function refusalOf(input: {
  scope: string;
  local: { userId: string } | null;
  userId: string;
  member?: { role: string; since: number } | null;
  accepted: Set<string>;
  kept: string[];
  counts: Record<LinkReason, number> & { devices?: number };
}): string;
/**
 * Whether a linked device may get data of a chat: a full device of the own
 * account for personal data, the own account for public chats, both
 * accounts of a direct chat and a member of a group as this device verified
 * it (`member`).
 */
declare function mayRead(input: {
  local: { userId: string } | null;
  peer: { userId: string; kind?: string } | null;
  chat: string;
  member?: { role: string; since: number } | null;
}): boolean;

export {
  canConnect,
  hasTurn,
  LinkReason,
  MeshScope,
  Planned,
  SYNC_TEXT_MAX,
  LIMITS,
  LINK_LIMIT,
  meshScope,
  accountScope,
  admits,
  planLinks,
  reasonOf,
  refusalOf,
  mayRead,
};
