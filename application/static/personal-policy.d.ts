import type { ItemState, PersonalOp, PlanContext } from './personal-merge.js';

declare function syncedResetOps(
  id: string,
  state: ItemState,
  ctx: PlanContext,
): PersonalOp[];

export { syncedResetOps };
