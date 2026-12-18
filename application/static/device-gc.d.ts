import type { AccountState } from './account-list.js';

type Kind = 'block' | 'seen';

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

declare function planRetire(options: {
  state: AccountState;
  actor: string;
  items: Item[];
  mutable?: boolean;
}): { ops: RetireOp[]; kept: Kept[] };
export { Kind, Item, RetireOp, Kept, planRetire };
