import type { AccountDevice, AccountState } from './account-list.js';
import type { KeysBody } from './list-keys.js';

type ChatMode = 'open' | 'ordinary' | 'closed';
type ChatKind = 'chat' | 'comments' | 'direct';
/** Who writes `message`: every member, or owners and administrators. */
type ChatWriters = 'all' | 'leaders';
/** What people see a chat as; computed, never stored. */
type ShownKind = 'chat' | 'group' | 'feed' | 'direct' | 'comments';
type MemberRole = 'owner' | 'admin' | 'member' | 'reader';

type EntryType =
  | 'message'
  | 'edit'
  | 'delete'
  | 'restore'
  | 'react'
  | 'vote'
  | 'pin'
  | 'unpin'
  | 'call'
  | 'recording'
  | 'end'
  | 'keys'
  | 'members'
  | 'about'
  | 'profile';

/**
 * `chat:<mode>:<id>` with the id of its founding, its comment lists
 * `chat:<mode>:<id>/<opId>` (not closed), and `direct:<low>_<high>`, which
 * is closed.
 */
interface ChatScope {
  scope: string;
  kind: ChatKind;
  mode: ChatMode;
  id: string;
  /** The post's opId of a comments list, otherwise `''`. */
  post: string;
}

/** A sealed entry names its key by commit. */
interface EntryHeader {
  v: 3;
  scope: string;
  userId: string;
  deviceId: string;
  opId: string;
  type: EntryType;
  /**
   * The opId the change concerns, `''` for new items. An `about` names
   * the chat's `about` it replaces, `''` for the first; the node refuses
   * any other with `entry/prior`.
   */
  target: string;
  /** The head position the author had loaded. */
  seen: number;
  /** Digests the entry keeps alive, ascending, at most 64. */
  blobs: string[];
  /**
   * The distinct digests the author stores under the operation: `blobs`
   * and every chunk, 0 to 65,536, at least `blobs.length` and 0 exactly
   * when `blobs` is empty. The node takes the entry only with that many.
   */
  parts: number;
  /** The commit of the chat key, `''` in clear entries. */
  key: string;
  salt: string;
  /**
   * The newest period record of the node that the author's device has
   * checked, `null` without one (H1). The reader keeps it for the daily
   * check.
   */
  record: RecordRef | null;
}

/**
 * A file named by its content. A malformed item, or a key that does not
 * fit the scope, is `entry/files`; `blob` or a non-empty `details`
 * missing from the header's `blobs` is `entry/blobs`.
 */
interface FileItem {
  /** The digest of the manifest. */
  blob: string;
  /** `b64u` of the file's own 32-byte key when sealed, `''` when open. */
  key: string;
  /** The digest of the details blob, or `''`. */
  details: string;
  name: string;
  mime: string;
  size: number;
  width?: number;
  height?: number;
  duration?: number;
  presentation?: 'circle' | 'voice';
  waveform?: string;
}

/** Ascending by tag. */
type Mention = [tag: string, peer: string];

interface Attached {
  mentions?: Mention[];
  files?: FileItem[];
}

/** Messages, posts of feeds and comments alike. */
interface MessageBody extends Attached {
  /** Up to 65,536 characters; the composer keeps 4,096 outside feeds. */
  content: string;
  title?: string;
  nick: string;
  timestamp: number;
  replyTo?: string;
  /** Only with `replyTo`. */
  quote?: string;
  forwarded?: { chat: string; op: string; nick: string };
}

interface EditBody {
  content: string;
  edited: number;
  title?: string;
  mentions?: Mention[];
}

/**
 * At most 256 added and 256 removed in one entry, each account once; a
 * chat has no limit. The first entry of a `chat:` list is `members` with
 * `prior: 0` that adds its author as `owner` and names its founding. Owners and admins add and
 * remove members and readers; only owners add, remove or change owners and
 * admins; everybody may remove themselves; an owner always remains
 * (`membersRule` of `chat-states.js`). Adding an account to an existing
 * member changes its role.
 */
interface MembersBody {
  /** Position of the newest `members` entry; 0 first (`entry/prior`). */
  prior: number;
  /** Ascending by `userId`. */
  add: { userId: string; role: MemberRole }[];
  /** Ascending. */
  remove: string[];
  /** Only in the first entry of a `chat:` list (`prior: 0`). */
  founding?: Founding;
}

/** Fixed for good at founding; `chatIdOf` makes the id of the scope. */
interface Founding {
  mode: ChatMode;
  writers: ChatWriters;
  founder: string;
  /** 16 random bytes, base64url. */
  salt: string;
}

/**
 * Name, description and picture of a chat, by an owner or admin; the
 * newest one counts. Sealed in a closed chat, so the node does not learn
 * them. `picture` is listed in `blobs` like `files`.
 */
interface AboutBody {
  /** 1 to 255 characters. */
  name: string;
  description?: string;
  picture?: FileItem;
}

interface EntryBodies {
  message: MessageBody;
  edit: EditBody;
  delete: { at: number };
  restore: { at: number };
  /** The author's whole set, ascending; empty removes it. */
  react: { reactions: string[] };
  /** The author's whole set; empty removes it. */
  vote: { choices: { label: string; occurrence: number }[] };
  pin: { at: number };
  unpin: { at: number };
  /**
   * `call` is the card's opId, the id that `call/start` gives; the node
   * refuses another one with `entry/call`.
   */
  call: { call: string; title: string; nick: string; timestamp: number };
  recording: { call: string; nick: string; timestamp: number };
  end: { at: number; peak?: number; names?: string[] };
  keys: KeysBody;
  members: MembersBody;
  about: AboutBody;
  /**
   * The author's picture in this chat, `null` when removed; the newest
   * one of an account counts. Never shown in the timeline nor unread.
   */
  profile: { picture: FileItem | null };
}

type EntryBody = EntryBodies[EntryType];

interface ParsedEntry {
  text: string;
  header: EntryHeader;
  chat: ChatScope;
  /** The clear body, `null` while sealed. */
  body: EntryBody | null;
  ct: Uint8Array | null;
  /** What the signature covers besides the header. */
  bytes: Uint8Array;
  sig: string;
}

interface CreatedEntry {
  text: string;
  header: EntryHeader;
  opId: string;
}

interface RecordRef {
  seq: number;
  /** Hex SHA-256, 64 characters. */
  hash: string;
}

type ListEntryHeader = EntryHeader;
type ParsedListEntry = ParsedEntry;
type CreatedListEntry = CreatedEntry;

interface ListCreateOptions<T extends EntryType = EntryType> {
  scope: string;
  type: T;
  target?: string;
  seen?: number;
  blobs?: string[];
  /** `blobs.length` when not given. */
  parts?: number;
  /** NFC text; `canonical.js` refuses other forms. */
  body: EntryBodies[T];
  userId: string;
  deviceId: string;
  signPrivate: CryptoKey;
  opId?: string;
  record?: RecordRef | null;
}

interface ListSealOptions<
  T extends EntryType = EntryType,
> extends ListCreateOptions<T> {
  key: { commit: string; material: Uint8Array };
}

/** The content the node appends under the opId. */
interface StoredContent {
  op: string;
  /** Shown entries up to and including this one. */
  shown: number;
}

interface StoredEntry {
  seq: number;
  period: number;
  operation: string;
  content: StoredContent | null;
  erased: boolean;
}

interface ReadStored {
  seq: number;
  period: number;
  operation: string;
  /** 0 when erased. */
  shown: number;
  entry: ParsedEntry | null;
}

declare module './chat-lists.js' {
  interface ChatsApi extends HaveEntries {}
}

interface HaveEntries {
  have(args: {
    chat: string;
    ops: [opId: string, digest: string][];
  }): Promise<{ ops: string[] }>;
}

interface GuestChats extends HaveEntries {
  append(args: { chat: string; ops: string[] }): Promise<{
    results: { status: 'stored' | 'duplicate' | 'refused'; code: string }[];
  }>;
  mark(args: { chat: string; op: string }): Promise<true>;
}

declare function entryDigest(text: string): Promise<string>;

declare const LIST_VERSION: 3;
declare const ENTRY_MAX_BYTES: number;
/** Bytes of the texts in one append, unless a single text is larger. */
declare const BATCH_BYTES: number;
/** Bytes a text takes in the message of a call. */
declare function wireBytes(text: string): number;
declare const HEADER_MAX_BYTES: number;
declare const BODY_MAX_BYTES: number;
declare const MAX_BLOBS: number;
declare const MAX_FILES: number;
declare const MAX_MENTIONS: number;
declare const MAX_PARTS: number;
declare const MESSAGE_LENGTH: number;
declare const POST_LENGTH: number;
declare const QUOTE_LENGTH: number;
declare const NAME_LENGTH: number;
declare const MENTION_TAG: RegExp;
declare const MENTION_PEER: RegExp;
declare const MODES: readonly ChatMode[];
declare const WRITERS: readonly ChatWriters[];
declare const ROLES: readonly MemberRole[];
declare const TYPES: readonly EntryType[];
declare const SHOWN: readonly EntryType[];
declare const KINDS: Readonly<Record<ChatKind, readonly EntryType[]>>;
declare const TARGETS: Readonly<
  Partial<Record<EntryType, readonly EntryType[]>>
>;

/** Throws `entry/chat` for an unknown scope. */
declare function chatOf(scope: string): ChatScope;
declare function isChat(scope: string): boolean;
/**
 * A chat, group or feed: `chat:<mode>:<id>`, not its comments. Each has a
 * roster; open chats keep only their owners and admins.
 */
declare function isListed(scope: string): boolean;
/**
 * A chat of kind `chat` in mode `ordinary` or `closed`: members with
 * roles, a roster and requests. Open chats, comments and direct chats
 * have none of them on the device.
 */
declare function isRostered(scope: string): boolean;
/** `null`, or `{ seq, hash }` with a count and 64 hex characters. */
declare function isRecordRef(value: unknown): value is RecordRef | null;
declare function isParts(header: { parts: unknown; blobs: string[] }): boolean;
declare function isShown(type: string): boolean;
declare function isSealed(chat: ChatScope, type: EntryType): boolean;
declare function fitsTarget(type: EntryType, targetType: EntryType): boolean;
/** An opId for changes, `''` or the replaced opId for `about`. */
declare function isTargetOf(type: string, target: string): boolean;
/** `writers` comes from the founding of a `chat:` list, `all` without one. */
declare function shownAs(chat: {
  scope: string;
  writers?: ChatWriters;
}): ShownKind;
/** The entry types of a chat shown so; `keys` only where it is closed. */
declare function typesOf(shown: ShownKind): EntryType[];
/** `b64u` of the first 16 bytes of `hashBody('chat-id', founding)`. */
declare function chatIdOf(founding: Founding): Promise<string>;
/**
 * The first `members` entry of a `chat:` list names its founding: mode
 * of the scope, the author as founder and owner, the id of the scope.
 * Fails `entry/founding`; null for every other `members` entry.
 */
declare function checkFounding(
  scope: string,
  header: { userId: string },
  body: MembersBody,
): Promise<Founding | null>;
/** Fails `entry/body`, or `entry/files` for a malformed file item. */
declare function checkBody<T extends EntryType>(
  type: T,
  body: unknown,
): EntryBodies[T];
/** The file items of a body: `files`, then an `about` picture. */
declare function filesOf(body: object): FileItem[];
/** Shape, sizes, mode and the clear body; no signature. */
declare function readEntry(text: string): ParsedEntry;
/** A GlobalStorage entry of `chat-entry`. */
declare function readStored(entry: StoredEntry): ReadStored;
/**
 * Reads the entry behind a stored one once for the life of the object given;
 * `null` when erased, an `entry/` code each time when it is wrong. Every
 * reader gets the same frozen result.
 */
type EntryReader = (entry: StoredEntry) => Readonly<ParsedEntry> | null;
declare function createEntryReader(): EntryReader;
declare function signedOf<T extends object>(
  header: T,
  bytes: Uint8Array,
): Promise<T & { content: string }>;

declare function derive(
  material: Uint8Array,
  header: { salt: string },
): Promise<{ hash: Uint8Array; key: Uint8Array; nonce: Uint8Array }>;

declare function finish<T extends { opId: string }>(
  header: T,
  payload: object,
  bytes: Uint8Array,
  signPrivate: CryptoKey,
): Promise<{ text: string; header: T; opId: string }>;

declare function readCt(text: unknown): Uint8Array;

/** Open and ordinary chats, and `keys`, `members` in closed ones. */
declare function createListEntry(
  options: ListCreateOptions,
): Promise<CreatedListEntry>;
/** Closed chats. */
declare function sealListEntry(
  options: ListSealOptions,
): Promise<CreatedListEntry>;
/**
 * The signature of a full device of `account` that was present in
 * `period`; without a period, a device present now.
 */
declare function verifyListEntry(
  parsed: ParsedEntry,
  account: AccountState | null,
  period?: number,
): Promise<AccountDevice>;
declare function openEntry(
  parsed: ParsedEntry,
  material: Uint8Array,
): Promise<EntryBody>;

export {
  ChatMode,
  ChatKind,
  ChatWriters,
  ShownKind,
  Founding,
  MemberRole,
  EntryType,
  ChatScope,
  EntryHeader,
  FileItem,
  Mention,
  MessageBody,
  EditBody,
  MembersBody,
  AboutBody,
  EntryBodies,
  EntryBody,
  ParsedEntry,
  CreatedEntry,
  ListEntryHeader,
  RecordRef,
  ParsedListEntry,
  CreatedListEntry,
  ListCreateOptions,
  ListSealOptions,
  StoredContent,
  StoredEntry,
  ReadStored,
  EntryReader,
  HaveEntries,
  GuestChats,
  entryDigest,
  LIST_VERSION,
  ENTRY_MAX_BYTES,
  BATCH_BYTES,
  wireBytes,
  HEADER_MAX_BYTES,
  BODY_MAX_BYTES,
  MAX_BLOBS,
  MAX_FILES,
  MAX_MENTIONS,
  MAX_PARTS,
  MESSAGE_LENGTH,
  POST_LENGTH,
  QUOTE_LENGTH,
  NAME_LENGTH,
  MENTION_TAG,
  MENTION_PEER,
  MODES,
  WRITERS,
  ROLES,
  TYPES,
  SHOWN,
  KINDS,
  TARGETS,
  chatOf,
  isChat,
  isListed,
  isRostered,
  shownAs,
  typesOf,
  chatIdOf,
  checkFounding,
  isRecordRef,
  isParts,
  isShown,
  isSealed,
  fitsTarget,
  isTargetOf,
  checkBody,
  filesOf,
  signedOf,
  derive,
  finish,
  createListEntry,
  sealListEntry,
  readCt,
  readEntry,
  readStored,
  createEntryReader,
  verifyListEntry,
  openEntry,
};
