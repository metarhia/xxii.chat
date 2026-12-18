import type { RecoverLists } from './node-history.js';
import type { Storage } from 'globalstorage';
import type { AccountState } from './account-list.js';
import type { FileItem, RecordRef } from './chat-entry.js';
import type { FileService } from './file-service.js';

/** The own device as the account list knows it. */
interface PersonalAccount {
  userId: string;
  deviceId: string;
  state: AccountState;
  signPrivate: CryptoKey;
  /** The seed of key number `number`. */
  seed(number: number): Promise<Uint8Array> | Uint8Array;
}

/**
 * The node calls of the personal list: `chats/append`, `personal/index`,
 * `personal/read` and `chats/read` on `personal:<userId>`.
 */
interface PersonalNode {
  online(): boolean;
  call(method: string, args: object): Promise<any>;
}

/** The device and scope a tab expects the unit to serve. */
interface PersonalBinding {
  scope: string;
  deviceId: string;
}

interface PersonalSyncOptions {
  storage: Storage;
  node: PersonalNode;
  account(): Promise<PersonalAccount | null>;
  /** H1: the newest record of the node the device checked. */
  recordOf?(): Promise<RecordRef | null>;
  nodeName?(): Promise<string>;
  /** Without it a record takes no new file (`personal/files`). */
  files?: Pick<FileService, 'seal' | 'stage' | 'copy' | 'release'>;
  broadcast?(event: string, data: unknown): void;
  report?(error: unknown): void;
  now?(): number;
  timers?: {
    set(task: () => void, delay: number): unknown;
    clear(id: unknown): void;
  };
}

/** `failed` with `personal/index` when the node's index does not hold. */
interface PersonalView {
  /** `reading` until the first whole read of the list is done. */
  state: 'off' | 'reading' | 'ready' | 'failed';
  code: string;
  stream: string;
  seq: number;
  scope?: string;
  userId?: string;
  deviceId?: string;
}

type PersonalValue = Record<string, unknown> & { operation?: string };

interface PersonalMutation {
  entity: string;
  target: string;
  /**
   * `null` clears a field. A new file is an outgoing file, held by the
   * file service; a file item comes only from the node (`personal/files`).
   */
  fields?: Record<string, unknown>;
  gone?: true;
}

/**
 * The worker's copy of the personal list. Values change at once and the
 * change waits in the outbox as a CRDT delta; a `set` carries the whole
 * state of its record on the living one, so changes of other devices to
 * other fields stay. A new copy reads the index and only the living
 * entries; later only the entries after its head.
 */
interface PersonalSync {
  /** Unit `personal` for personal-state.js. */
  api: {
    state(): Promise<PersonalView>;
    query(args: {
      entity: string;
      target?: string;
      targets?: string[];
      limit?: number;
      after?: string;
      expected?: PersonalBinding;
    }): Promise<{
      items: { id: string; value: PersonalValue | null }[];
      next: string | null;
    }>;
    mutate(
      args: (PersonalMutation | { batch: PersonalMutation[] }) & {
        expected?: PersonalBinding;
      },
    ): Promise<unknown>;
  };
  start(): Promise<void>;
  stop(): Promise<void>;
  /** Another account or device: the copy of the old one is closed. */
  restart(): Promise<void>;
  /** The own list changed: a checkpoint may be due. */
  membershipChanged(): Promise<void>;
  /**
   * Writes only the fields the record lacks; with `wholeRecord` only into
   * a record without a value. For an enrollment merge.
   */
  fillMissing(
    mutation: PersonalMutation,
    expected?: PersonalBinding,
    options?: { wholeRecord?: boolean },
  ): Promise<'committed' | 'unchanged'>;
  /** Sends the waiting changes now. */
  kick(): void;
  /** On a connection and on `chats/head` of the personal scope. */
  reconnected(): Promise<void>;
  recover: RecoverLists;
  /**
   * The key of a file whose manifest is `blob` in the stored entry
   * `operation` of the own list; null when it names no such file.
   */
  keyOf(
    chat: string,
    operation: string,
    blob: string,
  ): Promise<Uint8Array | null>;
  /**
   * The files the node holds for the record, by field, with the stored
   * `set` that holds them, as the source of a copy or a link; null before
   * the node holds a `set` with a file.
   */
  sourceOf(
    entity: string,
    target: string,
  ): Promise<{
    from: { chat: string; operation: string };
    files: Record<string, FileItem>;
  } | null>;
  /** A send in `chat` removes its draft. */
  sent(chat: string): Promise<void>;
  /** True while the record is read. */
  isBlocked(peer: string, userId: string): boolean;
  /** False while the record is read; asking starts the read. */
  isBlockKnown(peer: string, userId: string): boolean;
  /** The own change of the record waits for the node. */
  isPending(id: string): Promise<boolean>;
  state(): PersonalView;
}

declare function createPersonalSync(options: PersonalSyncOptions): PersonalSync;
/** The node calls over the worker's connection to the node. */
declare function personalNode(
  connection: () => {
    active: boolean;
    load(name: string): Promise<void>;
    api: any;
  } | null,
): PersonalNode;

export {
  PersonalBinding,
  PersonalAccount,
  PersonalNode,
  PersonalSyncOptions,
  PersonalView,
  PersonalMutation,
  PersonalValue,
  PersonalSync,
  createPersonalSync,
  personalNode,
};
