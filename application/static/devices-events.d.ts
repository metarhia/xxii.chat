import type { MembershipView } from './membership-view.js';

type DeviceEventType =
  | 'admitted'
  | 'revoked'
  | 'permissions'
  | 'admin'
  | 'recovered';

interface DeviceEvent {
  type: DeviceEventType;
  deviceId: string;
  text: string;
  at?: number;
}

interface Snapshot {
  userId: string;
  gen: number;
  admin: string;
  head: string;
  devices: Record<string, { name: string; preset: string; perms: string }>;
  revoked: string[];
}

interface Seen {
  snapshot: Snapshot | null;
  events: DeviceEvent[];
}

interface Store {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

declare const KEY: string;
declare const LIMIT: number;
declare function snapshotOf(membership: MembershipView): Snapshot;
declare function diffSnapshots(
  before: Snapshot | null,
  after: Snapshot,
  labels?: Record<string, string>,
): DeviceEvent[];
declare function loadSeen(storage?: Store | null): Seen;
declare function saveSeen(storage: Store | null | undefined, seen: Seen): void;
declare function advance(
  seen: Seen,
  membership: MembershipView,
  at: number,
  labels?: Record<string, string>,
): { seen: Seen; fresh: DeviceEvent[] };
declare function dismissAll(seen: Seen): Seen;

export {
  DeviceEventType,
  DeviceEvent,
  Snapshot,
  Seen,
  KEY,
  LIMIT,
  snapshotOf,
  diffSnapshots,
  loadSeen,
  saveSeen,
  advance,
  dismissAll,
};
