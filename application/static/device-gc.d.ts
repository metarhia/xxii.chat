import type { MembershipState } from './membership.js';

type Kind = 'block' | 'seen' | 'read' | 'draft';

interface Item {
  entity: string;
  target: string;
  value: Record<string, unknown>;
}

interface RetireOp {
  entity: string;
  target: string;
  fields: Record<string, null>;
}

interface Kept {
  entity: string;
  target: string;
  field: string;
  reason: string;
}

declare const MAX_FIELDS: number;

declare function fieldKind(
  entity: string,
  name: string,
): { kind: Kind; device: string } | null;
declare function planRetire(options: {
  state: MembershipState;
  actor: string;
  items: Item[];
  mutable?: boolean;
}): { ops: RetireOp[]; kept: Kept[] };
declare function checkRetire(options: {
  entity: string;
  fields: Record<string, unknown>;
  state: MembershipState;
  sender: string;
}): boolean;
declare function isRetireOp(fields: Record<string, unknown>): boolean;

export {
  Kind,
  Item,
  RetireOp,
  Kept,
  MAX_FIELDS,
  fieldKind,
  planRetire,
  checkRetire,
  isRetireOp,
};
