interface Item {
  id: string;
  value: any;
}

/** A change of fields, or with `gone` the deletion of the record. */
type PersonalOp =
  | { entity: string; target: string; fields: Record<string, unknown> }
  | { entity: string; target: string; gone: true };

type ItemState = Record<string, Item[]>;

interface PlanContext {
  device: string;
  now: number;
}

interface Placed {
  id: string;
  pos: number;
}

declare const LATER_NAME: string;
declare const SETTINGS_KEY: string;

declare function entitiesOf(id: string): string[];
declare function targetOf(entity: string, key: string): string;
declare function keyOfItem(entity: string, item: Item): string;
declare function viewSet(entity: string, items?: Item[]): any[];
declare function putOps(
  entity: string,
  key: string,
  fields?: Record<string, unknown>,
): PersonalOp[];
declare function removeOps(entity: string, key: string): PersonalOp[];
declare function isBlockedValue(value: unknown): boolean;
declare function blockOps(
  entity: string,
  key: string,
  value: unknown,
  device: string,
  blocked: boolean,
): PersonalOp[];
declare function between(before?: number, after?: number): number | null;
declare function placeOps(
  sorted: Placed[],
  id: string,
  index: number,
): Placed[];
declare function listIdOf(name: string): string;
interface VideoItem {
  vid: string;
  href: string;
  name: string;
  duration?: number;
}

declare function forgetOps(item: Pick<VideoItem, 'vid'>): PersonalOp[];
declare function settingsOps(
  id: string,
  values: Record<string, unknown>,
  key?: string,
): PersonalOp[];
declare function viewOf(id: string, state: ItemState): unknown;
declare function planOps(
  id: string,
  action: any,
  state: ItemState,
  ctx: PlanContext,
): PersonalOp[];
export {
  Item,
  VideoItem,
  PersonalOp,
  ItemState,
  PlanContext,
  Placed,
  LATER_NAME,
  SETTINGS_KEY,
  entitiesOf,
  targetOf,
  keyOfItem,
  viewSet,
  putOps,
  removeOps,
  isBlockedValue,
  blockOps,
  between,
  placeOps,
  listIdOf,
  forgetOps,
  settingsOps,
  viewOf,
  planOps,
};
