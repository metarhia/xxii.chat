type Fields = Record<string, string | number>;

interface DeltaLike {
  entity: string;
  target: string;
  data: Record<string, { $lww?: { value: unknown } } | undefined>;
}

declare const IMMUTABLE: Record<string, string[]>;

declare function immutableNames(entity: string): string[];
declare function userFieldOf(entity: string): string;
declare function fieldsOf(
  entity: string,
  record: Record<string, unknown> | undefined,
): Fields;
declare function violation(options: {
  record: Record<string, unknown> | undefined;
  delta: DeltaLike;
}): '' | 'immutable' | 'proof';
declare function directViolation(options: {
  record: Record<string, unknown> | undefined;
  delta: DeltaLike;
  userId: string;
}): '' | 'author' | 'foreign' | 'immutable' | 'proof';
declare function mayModify(options: {
  record: Record<string, unknown> | undefined;
  entity: string;
  user: string;
}): boolean;
declare function guardOf(
  check: (delta: DeltaLike) => boolean,
  replicaOf: () => {
    get(id: string): Record<string, unknown> | undefined;
  } | null,
): (delta: DeltaLike) => boolean;

export {
  Fields,
  DeltaLike,
  IMMUTABLE,
  immutableNames,
  userFieldOf,
  fieldsOf,
  violation,
  directViolation,
  mayModify,
  guardOf,
};
