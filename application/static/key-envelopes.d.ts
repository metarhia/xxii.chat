import type { Keyring, KeyRef } from './keyring.js';
import type { MembershipState } from './membership.js';
import type { MembershipStore } from './membership-store.js';
import type { KeyPair } from './suite.js';

type EnvelopeKind = 'issue' | 'relay';

type ResolveStore = (userId: string) => Promise<MembershipStore | null>;

interface EnvelopeSender {
  deviceId: string;
  signPrivate: CryptoKey;
  state: MembershipState;
}

interface EnvelopeRecipient {
  deviceId: string;
  state: MembershipState;
}

interface LocalDevice {
  userId: string;
  deviceId: string;
  encKeys: KeyPair;
}

interface Recipient {
  deviceId: string;
  userId: string;
  admission: string;
  history: 'full' | 'none';
  head: string;
}

interface Group {
  state: MembershipState;
}

interface Rotation {
  reason: 'none' | 'basis' | 'history' | 'explicit';
  epoch: number;
  basis: number;
}

interface Grant {
  ref: KeyRef;
  recipient: Recipient;
}

interface PlanOptions {
  scope: string;
  owner: string;
  groups: Group[];
  keyring: Keyring;
  self: string;
  explicit?: boolean;
  canCreate?: boolean;
  distribution?: boolean;
}

interface DistributeOptions extends Omit<PlanOptions, 'self'> {
  sender: EnvelopeSender;
}

interface CreatedEnvelope {
  text: string;
  body: Record<string, unknown>;
  token: string;
}

declare const ENVELOPE_MAX_BYTES: number;

declare function admissionOf(entry: {
  admission?: string;
  deviceId: string;
}): string;
declare function tokenOf(recipient: {
  deviceId: string;
  admission: string;
}): string;
declare function canDistribute(
  state: MembershipState,
  deviceId: string,
  scope: unknown,
  kind: EnvelopeKind,
): boolean;
declare function createEnvelope(options: {
  keyring: Keyring;
  ref: KeyRef;
  sender: EnvelopeSender;
  recipient: EnvelopeRecipient;
}): Promise<CreatedEnvelope>;
declare function acceptEnvelope(options: {
  text: string;
  local: LocalDevice;
  resolve: ResolveStore;
  keyring: Keyring;
}): Promise<{
  ref: KeyRef;
  isNew: boolean;
  sender: string;
  kind: EnvelopeKind;
}>;
declare function recipientsOf(scope: unknown, groups: Group[]): Recipient[];
declare function basisOf(groups: Group[]): number;
declare function planDistribution(options: PlanOptions): {
  rotate: Rotation | null;
  grants: Grant[];
};
declare function distribute(options: DistributeOptions): Promise<{
  envelopes: Array<{ text: string; recipient: string }>;
  rotated: { ref: KeyRef; reason: Rotation['reason'] } | null;
}>;

export {
  EnvelopeKind,
  ResolveStore,
  EnvelopeSender,
  EnvelopeRecipient,
  LocalDevice,
  Recipient,
  Group,
  Rotation,
  Grant,
  PlanOptions,
  DistributeOptions,
  CreatedEnvelope,
  ENVELOPE_MAX_BYTES,
  admissionOf,
  tokenOf,
  canDistribute,
  createEnvelope,
  acceptEnvelope,
  recipientsOf,
  basisOf,
  planDistribution,
  distribute,
};
