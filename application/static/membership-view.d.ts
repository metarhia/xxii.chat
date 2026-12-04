import type { StoreStatus, ConflictKind } from './membership-store.js';

interface DeviceView {
  deviceId: string;
  name: string;
  kind: string;
  perms: string[];
  preset: string;
  admin: boolean;
  since: number;
  history: 'full' | 'none' | null;
}

interface MembershipView {
  userId: string;
  head: string;
  gen: number;
  seq: number;
  count: number;
  epoch: number;
  admin: string;
  devices: DeviceView[];
  revoked: string[];
  recovery: { registered: boolean; serial: number };
  conflict: {
    kind: ConflictKind;
    at: string;
    gen: number;
    events: string[];
    tips: string[];
  } | null;
  orphans: string[];
  pending: string | null;
  relinquished: boolean;
  mutable: boolean;
  distribution: boolean;
}

declare function viewOf(status: StoreStatus): MembershipView;

export { DeviceView, MembershipView, viewOf };
