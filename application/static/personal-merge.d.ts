interface Item {
  id: string;
  value: any;
}

interface PersonalOp {
  entity: string;
  target: string;
  fields: Record<string, unknown>;
}

type ItemState = Record<string, Item[]>;

interface PlanContext {
  device: string;
  now: number;
}

interface Placed {
  id: string;
  pos: number;
}

declare const LATER: string;
declare const LATER_NAME: string;
declare const MAX_HISTORY: number;
declare const SETTINGS_KEY: string;

declare function entitiesOf(id: string): string[];
declare function hashText(value: string): string;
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
declare function viewBlocked(entity: string, items?: Item[]): string[];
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
declare function viewPins(
  entity: string,
  items?: Item[],
): Array<{ key: string; order: number }>;
declare function pinOps(
  entity: string,
  key: string,
  items: Item[] | undefined,
  pinned: boolean,
): PersonalOp[];
declare function movePinOps(
  entity: string,
  key: string,
  items: Item[] | undefined,
  index: number,
): PersonalOp[];
declare function listIdOf(name: string): string;
declare function itemIdOf(listId: string, vid: string): string;
declare function viewPlaylists(lists?: Item[], entries?: Item[]): any[];
declare function viewHistory(items?: Item[], max?: number): any[];
declare function progressOps(item: any, now: number): PersonalOp[];
declare function forgetOps(item: any, now: number): PersonalOp[];
declare function marksOf(
  value: unknown,
): Array<{ device: string; t: number; at: number }>;
declare function floorOf(value: unknown): number;
declare function isRead(
  message: { timestamp: number; arrived?: number },
  value: unknown,
): boolean;
declare function viewRead(items?: Item[]): Map<string, any>;
declare function readOps(
  key: string,
  value: unknown,
  device: string,
  t: number,
  at: number,
): PersonalOp[];
declare function viewDrafts(items?: Item[]): Map<string, any>;
declare function draftOps(
  action: any,
  value: unknown,
  ctx: PlanContext,
): PersonalOp[];
declare function split(
  id: string,
  values: Record<string, unknown>,
): { portable: Record<string, unknown>; local: Record<string, unknown> };
declare function settingsOps(
  id: string,
  values: Record<string, unknown>,
  key?: string,
): PersonalOp[];
declare function viewSettings(
  id: string,
  items?: Item[],
  key?: string,
): Record<string, unknown>;
declare function viewVolumes(items?: Item[]): Map<string, number>;
declare function viewOf(id: string, state: ItemState): unknown;
declare function planOps(
  id: string,
  action: any,
  state: ItemState,
  ctx: PlanContext,
): PersonalOp[];
declare function valueOf(state: ItemState, id: string, key: string): unknown;

export {
  Item,
  PersonalOp,
  ItemState,
  PlanContext,
  Placed,
  LATER,
  LATER_NAME,
  MAX_HISTORY,
  SETTINGS_KEY,
  entitiesOf,
  hashText,
  targetOf,
  keyOfItem,
  viewSet,
  putOps,
  removeOps,
  isBlockedValue,
  viewBlocked,
  blockOps,
  between,
  placeOps,
  viewPins,
  pinOps,
  movePinOps,
  listIdOf,
  itemIdOf,
  viewPlaylists,
  viewHistory,
  progressOps,
  forgetOps,
  marksOf,
  floorOf,
  isRead,
  viewRead,
  readOps,
  viewDrafts,
  draftOps,
  split,
  settingsOps,
  viewSettings,
  viewVolumes,
  viewOf,
  planOps,
  valueOf,
};
