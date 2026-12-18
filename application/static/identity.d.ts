import type { DeviceRecord } from './identity-records.js';
import type { IdentityEnv, PersistResult } from './identity-storage.js';
import type { DeviceKind } from './identity-records.js';
import type { RuntimeKeys } from './identity-storage.js';
import type { SuiteReport } from './suite.js';
import type { AccountStore } from './account-store.js';
import type { AccountSource } from './account-storage.js';
import type { AccountSummary } from './account-view.js';
import type { Answer, Expect } from './auth.js';
import type { Credential } from './device-credential.js';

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

interface IdentityApi {
  state(): Promise<IdentitySnapshot>;
  ready(): Promise<IdentitySnapshot>;
  identity(): Promise<PublicIdentity | null>;
  capabilities(): Promise<IdentityCapabilities>;
  membership(): Promise<AccountSummary>;
  /** `peer/scope` for an empty scope or one over 256 characters. */
  credential(args: { scope: string }): Promise<Credential>;
  sign(args: { data: string }): Promise<{ signature: string }>;
  reset(args: { confirm: string }): Promise<IdentitySnapshot>;
}

interface RespondOptions {
  challenge: string;
  expect: Expect;
  channel: Uint8Array;
  withEvents?: boolean;
  judged?: string | null;
}

interface IdentityServiceOptions {
  storage?: import('globalstorage').Storage;
  name?: string;
  kind?: DeviceKind;
  createEnv?: () => IdentityEnv;
  check?: () => Promise<SuiteReport>;
  createAccount?: AccountSource;
}

interface IdentityService {
  api: IdentityApi;
  start(): Promise<void>;
  use<T>(task: (keys: RuntimeKeys) => Promise<T> | T): Promise<T>;
  respond(options: RespondOptions): Promise<Answer>;
  useAccount<T>(task: (store: AccountStore) => Promise<T> | T): Promise<T>;
  enroll(fields: {
    genesis: string;
    events: string[];
    /** The node's periods of `events`; 1 while unknown. */
    periods?: number[];
    policy: 'merge' | 'replace';
    id: string;
    expected?: string;
    destination?: string;
  }): Promise<{ userId: string; from: string }>;
  snapshot(): IdentitySnapshot;
}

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
  RespondOptions,
  IdentityServiceOptions,
  IdentityService,
  createIdentityService,
};
