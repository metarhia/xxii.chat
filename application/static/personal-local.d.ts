import type { Item, PersonalOp } from './personal-merge.js';

declare function itemOfSettings(
  entity: string,
  values: Record<string, unknown>,
  key?: string,
): Item;

declare function applyQueued(items: Item[], ops: PersonalOp[]): Item[];

export { applyQueued, itemOfSettings };
