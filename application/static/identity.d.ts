import type { DeviceRecord } from './identity-records.js';
import type { IdentityEnv, PersistResult } from './identity-storage.js';
import type { DeviceKind } from './identity-records.js';
import type { RuntimeKeys } from './identity-storage.js';
import type { SuiteReport } from './suite.js';
import type { MembershipStore } from './membership-store.js';
import type { MembershipSource } from './membership-storage.js';
import type { Answer, Expect } from './auth.js';
import type { Credential } from './peer-session.js';
import type { MembershipView } from './membership-view.js';

type IdentityState =
  | 'starting'
  | 'ready'
  | 'unsupported'
  | 'unavailable'
  | 'lost'
  | 'corrupt'
  | 'locked'
  | 'error';

interface IdentityStatus {
  state: IdentityState;
  code: string;
  reason: string;
  missing: string[];
}

interface IdentitySnapshot extends IdentityStatus {
  protocol: number;
  suite: string;
  persisted: PersistResult | 'unknown';
  isNew: boolean;
}

interface PublicIdentity {
  userId: string;
  deviceId: string;
  descriptor: DeviceRecord;
  genesis: string;
  createdAt: number;
  enrolled: {
    from: string;
    policy: 'merge' | 'replace';
    id: string;
    at: number;
  } | null;
  fingerprints: { user: string[]; device: string[] };
}

interface IdentityCapabilities {
  protocol: number;
  suite: string;
  supported: boolean;
  missing: string[];
  identity: boolean;
}

type MembershipSummary =
  | { state: 'off' | 'error'; code: string }
  | ({ state: 'ready'; code: string } & MembershipView);

interface IdentityApi {
  state(): Promise<IdentitySnapshot>;
  ready(): Promise<IdentitySnapshot>;
  identity(): Promise<PublicIdentity | null>;
  capabilities(): Promise<IdentityCapabilities>;
  membership(): Promise<MembershipSummary>;
  credential(): Promise<Credential>;
  sign(args: { data: string }): Promise<{ signature: string }>;
  reset(args: { confirm: string }): Promise<IdentitySnapshot>;
}

interface RespondOptions {
  challenge: string;
  expect: Expect;
  channel: Uint8Array;
  withProof?: boolean;
  judged?: string | null;
}

interface IdentityServiceOptions {
  storage?: import('globalstorage').Storage;
  name?: string;
  kind?: DeviceKind;
  createEnv?: () => IdentityEnv;
  check?: () => Promise<SuiteReport>;
  createMembership?: MembershipSource;
}

interface IdentityService {
  api: IdentityApi;
  start(): Promise<void>;
  use<T>(task: (keys: RuntimeKeys) => Promise<T> | T): Promise<T>;
  respond(options: RespondOptions): Promise<Answer>;
  useMembership<T>(
    task: (store: MembershipStore) => Promise<T> | T,
  ): Promise<T>;
  enroll(fields: {
    genesis: string;
    events: string[];
    policy: 'merge' | 'replace';
    id: string;
    expected?: string;
    destination?: string;
  }): Promise<{ userId: string; from: string }>;
  snapshot(): IdentitySnapshot;
}

declare const RESET_CONFIRM: string;

declare function createIdentityService(
  options?: IdentityServiceOptions,
): IdentityService;

export {
  IdentityState,
  IdentityStatus,
  IdentitySnapshot,
  PublicIdentity,
  IdentityCapabilities,
  IdentityApi,
  MembershipSummary,
  RespondOptions,
  IdentityServiceOptions,
  IdentityService,
  RESET_CONFIRM,
  createIdentityService,
};
