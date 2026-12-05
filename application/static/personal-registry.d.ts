type Scope = 'portable' | 'device' | 'secret' | 'never';

interface FieldSpec {
  type: 'bool' | 'enum' | 'int' | 'text';
  default: unknown;
  options?: unknown[];
  min?: number;
  max?: number;
  pattern?: RegExp;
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
}

interface StorageEntry {
  kind: string;
  name: string;
  category: string;
  scope: Scope;
  isPrefix: boolean;
}

interface RegisterDelta {
  entity: string;
  target: string;
  data: Record<string, { $lww?: { value: unknown } }>;
}

declare const SCOPES: Scope[];
declare const MAX_TARGET: number;
declare const MAX_KEY: number;
declare const CATEGORIES: Category[];
declare const STORAGE: StorageEntry[];

declare function categoryOf(id: string): Category | null;
declare function classify(kind: string, name: string): StorageEntry | null;
declare function portableFields(id: string): string[];
declare function defaultsOf(id: string): Record<string, unknown>;
declare function checkField(spec: FieldSpec, value: unknown): boolean;
declare function checkValue(id: string, name: string, value: unknown): boolean;
declare function validateDelta(input: {
  delta: RegisterDelta;
  header?: object;
}): true | string;

export {
  Scope,
  FieldSpec,
  ResetRule,
  Category,
  StorageEntry,
  RegisterDelta,
  SCOPES,
  MAX_TARGET,
  MAX_KEY,
  CATEGORIES,
  STORAGE,
  categoryOf,
  classify,
  portableFields,
  defaultsOf,
  checkField,
  checkValue,
  validateDelta,
};
