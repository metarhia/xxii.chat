import type { AccountView } from './account-view.js';

type DeviceEventType = 'added' | 'removed' | 'admin' | 'recovered';

interface DeviceEvent {
  type: DeviceEventType;
  deviceId: string;
  text: string;
  at?: number;
}

interface Snapshot {
  userId: string;
  admin: string;
  head: string;
  devices: Record<string, { name: string; kind: string }>;
  removed: string[];
}

interface Seen {
  snapshot: Snapshot | null;
  events: DeviceEvent[];
}

interface Store {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

declare function snapshotOf(membership: AccountView): Snapshot;
declare function diffSnapshots(
  before: Snapshot | null,
  after: Snapshot,
  labels?: Record<string, string>,
): DeviceEvent[];
declare function loadSeen(storage?: Store | null): Seen;
declare function saveSeen(storage: Store | null | undefined, seen: Seen): void;
declare function advance(
  seen: Seen,
  membership: AccountView,
  at: number,
  labels?: Record<string, string>,
): { seen: Seen; fresh: DeviceEvent[] };
declare function dismissAll(seen: Seen): Seen;

export {
  DeviceEventType,
  DeviceEvent,
  Snapshot,
  Seen,
  snapshotOf,
  diffSnapshots,
  loadSeen,
  saveSeen,
  advance,
  dismissAll,
};
