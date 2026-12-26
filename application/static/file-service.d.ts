import type { Storage } from 'globalstorage';
import type { FileItem } from './chat-entry.js';
import type { OutgoingFile } from './chat-lists.js';
import type { NodeBlobs } from './node-blobs.js';
import type { FileSettings, SettingsPatch } from './file-settings.js';
import type { RecordingShares } from './file-shares.js';
import type { FileDetails } from './file-details.js';
import type { WatchPage } from './file-watch.js';

/** A chat scope, or `personal:<userId>` of the account. */
type FileScope = string;

/**
 * A file as an entry names it. The key comes from that verified entry, or
 * from an own item not stored yet, never from the route.
 */
interface FileEntry {
  chat: FileScope;
  /** The opId of the entry that names the file. */
  operation: string;
  /** The manifest digest. */
  blob: string;
}

interface FileRoute extends FileEntry {
  /** From the address and the message; served as they are. */
  name: string;
  mime: string;
  /**
   * The size the message declares; a file of another size is refused.
   * Without it a file is only streamed, never kept.
   */
  size?: number;
}

/** One place to ask for a stored blob: a device, a member or a viewer. */
interface BlobPeer {
  get(
    entry: FileEntry,
    id: string,
    signal: AbortSignal,
  ): Promise<Uint8Array | null>;
  /** It gave bytes of another digest. */
  refuse?(entry: FileEntry, id: string): void;
}

/** An outgoing file may carry details, sealed as a blob of their own. */
type SentFile = OutgoingFile & { details?: FileDetails };

type FetchResult =
  | { state: 'complete' }
  | {
      state: 'unavailable' | 'cancelled' | 'failed' | 'quota';
      code: string;
    };

interface FilesState {
  state: 'ready' | 'no-access';
  settings: FileSettings;
  /** Bytes of the cache and its limit. */
  bytes?: number;
  limit?: number;
  /** `waiting` while queued or while the node is busy. */
  active?: Array<{
    chat: string;
    blob: string;
    state: 'waiting' | 'running';
    count?: number;
    stored?: number;
  }>;
  /**
   * Progress of `seal`, `stage` and `place` in file bytes. A resumed upload
   * includes confirmed parts at its first update. The worker reports
   * `protectedfiles/sending` with `state: 'stopped'` on failure or cancel.
   */
  sending?: Array<{
    chat: string;
    opId: string;
    state: 'sealing' | 'uploading';
    size: number;
    done: number;
  }>;
}

/** Worker unit `protectedfiles`. */
type FilesUnit = FileActions & RecordingShares;

interface FileActions {
  /** Hands a file over before `chat/send`; `local` is its handle. */
  hold(
    args: { stream: string; chat: FileScope; size: number },
    context: { getStream(id: string): unknown },
  ): Promise<{ local: string }>;
  /** `size` is the one the message declares. */
  fetch(args: FileEntry & { size: number }): Promise<FetchResult>;
  details(
    page: WatchPage,
    context?: { signal: AbortSignal },
  ): Promise<string | null>;
  cancel(args: { chat: FileScope; blob: string }): { cancelled: boolean };
  /** Not a file that waits to be sent, nor one in use. */
  evict(args: { chat: FileScope; blob: string }): Promise<{
    evicted: boolean;
  }>;
  state(): Promise<FilesState>;
  configure(patch?: SettingsPatch): Promise<FileSettings>;
  settings(): Promise<FileSettings>;
}

/**
 * What other devices may get, for `protected-file-links.js`: the manifest
 * or a chunk of the file `blob` of an entry, re-sealed from the cached
 * copy. The caller checks the right to the entry first.
 */
interface ServedBlobs {
  has(entry: FileEntry, id: string): Promise<boolean>;
  read(entry: FileEntry, id: string): Promise<Uint8Array | null>;
  /** An own entry not stored yet: whoever gets the entry gets its files. */
  isPending(
    entry: Pick<FileEntry, 'chat' | 'operation' | 'blob'>,
  ): Promise<boolean>;
}

interface WatchCache {
  read(id: string): Promise<Uint8Array | null>;
  saved(): Promise<string[]>;
  keep(id: string, bytes: Uint8Array): Promise<void>;
  remove(): Promise<void>;
}

interface FileService {
  api: FileActions;
  watch(page: WatchPage): Promise<WatchCache>;
  blobs: ServedBlobs;
  /** `api.hold` for a stream of the worker, such as a recording. */
  hold(
    args: { chat: FileScope; size: number },
    source: ReadableStream<Uint8Array> | AsyncIterable<Uint8Array>,
  ): Promise<{ local: string }>;
  /**
   * A handle on a file of the entry `from` (default: the entry `operation`
   * of `chat`) for a new entry of `chat`. Between two sealed or two open
   * scopes it names the same file, and `stage` copies it on the node with
   * no bytes; otherwise the file is fetched and sealed or opened anew.
   */
  copy(
    chat: FileScope,
    file: FileItem & {
      operation?: string;
      from?: { chat: FileScope; operation: string };
    },
  ): Promise<OutgoingFile>;
  /**
   * The blob the file gets when `copy` puts it into `chat`: the same
   * between two sealed or two open scopes; from a sealed into an open one
   * the address of its opened bytes, fetched once and kept in memory;
   * `''` into a sealed one, where the key is new.
   */
  blobOf(
    chat: FileScope,
    file: FileItem & {
      operation?: string;
      from?: { chat: FileScope; operation: string };
    },
  ): Promise<string>;
  /** At `send`: the handles become the item's; `files/unknown` if gone. */
  claim(chat: FileScope, opId: string, files: OutgoingFile[]): Promise<void>;
  /**
   * Seals the files on this device, without the node, and gives the
   * body's `files` and `blobs`; linked devices may read them at once. A
   * file of a sealed scope gets a random key once; sealing again gives the
   * same result. `parts` counts the distinct digests the operation will
   * hold, as the signed header names them: blobs, details and chunks.
   */
  seal(
    chat: FileScope,
    opId: string,
    files: SentFile[],
  ): Promise<{ files: FileItem[]; blobs: string[]; parts: number }>;
  /**
   * Uploads the item, chunks first and the manifest last, resuming, or
   * copies a named file on the node. Gives `blobs` and `parts`, the count
   * of distinct digests under the operation. `files/unsealed` before
   * `seal`.
   */
  stage(
    chat: FileScope,
    opId: string,
  ): Promise<{ blobs: string[]; parts: number }>;
  /**
   * Puts the files of a direct chat's entry on a node that lacks them,
   * each part from this device, else from the own node or the contact's
   * devices, chunks first and the manifest last: on the contact's node as
   * guest, or on the own node for a file of the contact's entry. `op` is
   * the signed entry. A part the node holds from this device goes on from
   * its ranges; `blob/sent` means the node has the entry.
   */
  place(
    entry: { chat: FileScope; op: string; opId: string; files: FileItem[] },
    target: Pick<NodeBlobs, 'putBytes'>,
  ): Promise<{ blobs: string[]; parts: number }>;
  /** The item is stored or cancelled: handles go, bytes stay as cache. */
  release(chat: FileScope, opId: string, files: OutgoingFile[]): Promise<void>;
  /** The handles of `from` become those of `to`, sent again under it. */
  rebind(
    chat: FileScope,
    from: string,
    to: string,
    files: OutgoingFile[],
  ): Promise<void>;
  /**
   * The last entry of `chat` that names `blob` is gone: the chat stops
   * using it, and the cached copy goes with its last use.
   */
  unuse(chat: FileScope, blob: string): Promise<void>;
  /** Handles and uses of a chat, for `chat/forget`. */
  forget(chat: FileScope): Promise<void>;
  /** Files of newly stored entries; fetched as the settings want. */
  want(chat: FileScope, files: FileItem[]): Promise<void>;
  /**
   * Waits in order for a place; `urgent: false` goes after the others.
   * Keeps only a file of the declared `size` that fits the cache limit
   * (`file/size`, `file/too-large`); the cache counts checked bytes.
   */
  fetch(
    args: FileEntry & { size: number },
    urgent?: boolean,
  ): Promise<FetchResult>;
  describe(
    route: FileRoute,
  ): Promise<{ name: string; mime: string; length: number }>;
  /**
   * Whether `error` of `describe` or `range` is final: the node has the
   * entry and not its file. Otherwise the file may still arrive.
   */
  isGone(route: FileRoute, error: unknown): Promise<boolean>;
  /** A cache miss returns `null`. A HEAD request never queues a download. */
  serveLocal(
    route: FileRoute,
    request: Request,
    options?: {
      contentType?: string;
      waitUntil?: (lifetime: Promise<void>) => void;
    },
  ): Promise<Response | null>;
  range(
    route: FileRoute,
    start: number,
    end: number,
    signal?: AbortSignal,
  ): AsyncGenerator<Uint8Array, void, undefined>;
}

interface Account {
  (): Promise<{ userId: string; deviceId: string } | null>;
  signal?(): AbortSignal | undefined;
}

declare function createFileService(options: {
  storage: Storage;
  account: Account;
  /**
   * The key a verified entry gives the file: empty for an open file,
   * `null` when the entry is unknown or does not name it.
   */
  keyOf(
    chat: FileScope,
    operation: string,
    blob: string,
  ): Promise<Uint8Array | null>;
  /** Whether the own node has the entry, as far as the device knows. */
  isStored?(chat: FileScope, operation: string): Promise<boolean>;
  nodeBlobs?: NodeBlobs | null;
  /** Devices and members to ask, in order, before the node. */
  peers?(entry: FileEntry): BlobPeer[];
  broadcast?: (name: string, data: unknown) => void;
  report?: (error: Error) => void;
  now?: () => number;
}): FileService;

export {
  FileScope,
  FileEntry,
  FileRoute,
  BlobPeer,
  SentFile,
  FetchResult,
  FilesState,
  FilesUnit,
  ServedBlobs,
  WatchCache,
  FileService,
  createFileService,
};
