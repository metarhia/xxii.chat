import type { Invitation } from './pairing-invitation.js';
import type { PairingSession } from './pairing-session.js';
import type {
  MergeCounts,
  MergeReview,
  MergeStatus,
} from './enrollment-merge.js';

interface InviteMaterial {
  qr: string | null;
  link: string | null;
  code: string | null;
}

interface Transport {
  kind: 'server' | 'mesh';
  device?: string;
  tunnel?: boolean;
}

interface FlowBase {
  id: string;
  method: string;
  origin: string;
  exp: number;
  transport: Transport;
  queue: Promise<unknown>;
  waiter: { resolve(text: string): void } | null;
  sent: number;
  notice: string;
  enrolled: { userId: string } | null;
  material: InviteMaterial | null;
  resuming?: boolean;
  marked?: boolean;
  from?: string;
  mergeReview?: MergeReview;
  [name: string]: unknown;
}

type Flow = FlowBase &
  (
    | { role: 'admin' | 'join'; session: PairingSession }
    | { role: 'relay'; status: string; error: string }
  );

interface DeviceLine {
  deviceId: string;
  name: string;
  kind: string;
  fingerprint: string[];
}

interface FlowView {
  role: 'admin' | 'join' | 'relay';
  id: string;
  transport: 'server' | 'mesh';
  method: string;
  origin: string;
  expires: number;
  notice: string;
  enrolled: { userId: string } | null;
  resuming: boolean;
  status: string;
  error: string;
  material: InviteMaterial | null;
  mode?: string;
  needs?: 'sas' | 'fingerprint' | 'optional';
  user?: string | null;
  userRows?: string[];
  sas?: string | null;
  self?: DeviceLine;
  peer?: DeviceLine | null;
  rev?: number;
  terms?: { perms: string[]; history: string } | null;
  policy?: string;
  merge?: MergeCounts;
  mergeStatus?: MergeStatus;
  approved?: boolean;
  peerApproved?: boolean;
}

declare function coded(code: string): Error & { code: string };
declare function isDone(flow: Flow | null): boolean;
declare function flowView(flow: Flow): FlowView;
declare function offerText(flow: Flow): string;
declare function readOffer(
  text: string,
  origin: string,
  now: number,
): { v: number; id: string; origin: string; exp: number };
declare function targetOf(
  args: { text?: string; code?: string },
  origin: string,
  now: number,
): { invite?: Invitation; code?: string; target?: unknown };
declare function materialOf(
  invite: Invitation,
  code: string | null,
): InviteMaterial;

export {
  InviteMaterial,
  Transport,
  Flow,
  DeviceLine,
  FlowView,
  coded,
  isDone,
  flowView,
  offerText,
  readOffer,
  targetOf,
  materialOf,
};
