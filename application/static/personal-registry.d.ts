type Scope = 'portable' | 'device' | 'secret' | 'never';

interface FieldSpec {
  type: 'bool' | 'enum' | 'int' | 'text' | 'avatar' | 'file' | 'check';
  default?: unknown;
  options?: unknown[];
  min?: number;
  max?: number;
  pattern?: RegExp;
  check?: (value: unknown) => boolean;
}

/** `chat-entry.d.ts` `FileItem` of a personal record. */
interface FileItem {
  blob: string;
  /** `b64u` of the file's own 32-byte key: personal files are sealed. */
  key: string;
  /** The details digest, or `''`. */
  details: string;
  name: string;
  mime: string;
  size: number;
  width?: number;
  height?: number;
  duration?: number;
}

interface ResetRule {
  synced: 'none' | 'defaults' | 'tombstone';
}

interface Category {
  id: string;
  entity: string;
  scope: Scope;
  merge: string;
  reset: ResetRule;
  fields?: Record<string, FieldSpec>;
  /** Paged collections: the time that orders them, newest first. */
  newest?: (value: unknown) => unknown;
}

interface StorageEntry {
  kind: string;
  name: string;
  category: string;
  scope: Scope;
  isPrefix: boolean;
}

declare const MAX_TARGET: number;
declare const CATEGORIES: Category[];

declare function categoryOf(id: string): Category | null;
declare function classify(kind: string, name: string): StorageEntry | null;
declare function portableFields(id: string): string[];
declare function defaultsOf(id: string): Record<string, unknown>;
declare function isFileItem(value: unknown): value is FileItem;
/** A file a tab hands over for upload: its media fields and `local`. */
declare function isOutgoingFile(
  value: unknown,
): value is Omit<FileItem, 'blob' | 'key' | 'details'> & { local: string };
/** Any collection, also `internal` ones. */
declare function checkStored(id: string, name: string, value: unknown): boolean;
/** Collections that tabs may change; file fields also take outgoing files. */
declare function checkValue(id: string, name: string, value: unknown): boolean;
/** The field holds a file of the collection of `id`. */
declare function isFileField(id: string, name: string): boolean;
/** The file items of the file fields of a value. */
declare function filesOf(id: string, value: unknown): FileItem[];
/** Digests of the files a value names with their details, sorted. */
declare function blobsOf(id: string, value: unknown): string[];
declare function isPaged(id: string): boolean;
/** Sorts ascending from the newest record; unique by `id`. */
declare function newestOf(entity: string, id: string, value: unknown): string;

export {
  Scope,
  FieldSpec,
  FileItem,
  ResetRule,
  Category,
  StorageEntry,
  MAX_TARGET,
  CATEGORIES,
  categoryOf,
  classify,
  portableFields,
  defaultsOf,
  isFileItem,
  isOutgoingFile,
  checkStored,
  checkValue,
  blobsOf,
  filesOf,
  isFileField,
  isPaged,
  newestOf,
};
