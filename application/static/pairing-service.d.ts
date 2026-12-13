import type { IdentityService } from './identity.js';
import type { PairingRelay } from './pairing-relay.js';
import type { Journal } from './pairing-journal.js';
import type { MeshNote } from './mesh-notes.js';
import type { FlowView } from './pairing-view.js';
import type {
  EnrollmentMerge,
  MergeAddresses,
  MergeCounts,
  MergeStatus,
} from './enrollment-merge.js';

interface PeerLine {
  deviceId: string;
  name: string;
  userId: string;
  fingerprint: string[];
}

interface LinkView {
  flow: FlowView | null;
  incoming: { id: string; from: string; origin: string; exp: number } | null;
  peers: PeerLine[];
  notes: MeshNote[];
}

interface MeshMessage {
  device: string;
  kind: 'offer' | 'message' | 'request' | 'closed';
  id: string;
  text: string;
}

interface PairingOptions {
  identity: IdentityService;
  relay: PairingRelay;
  journal: Journal;
  origin: string;
  broadcast?: (name: string, data: LinkView | { device: string }) => void;
  now?: () => number;
  onEnrolled?: (result: { userId: string }) => Promise<void> | void;
  onAdmitted?: (result: { deviceId: string }) => Promise<void> | void;
  send?: ((message: MeshMessage) => void) | null;
  ttl?: number;
  askMs?: number;
  merge?: EnrollmentMerge | null;
}

interface PairingApi {
  state(): Promise<LinkView>;
  mergePreview(args?: {
    addresses?: MergeAddresses;
  }): Promise<MergeCounts | null>;
  mergeStatus(): Promise<MergeStatus>;
  invite(args: {
    method: 'qr' | 'link' | 'code';
    transport?: 'server' | 'mesh';
    device?: string;
    ttl?: number;
    withCode?: boolean;
  }): Promise<LinkView>;
  join(args: {
    text?: string;
    code?: string;
    policy: 'merge' | 'replace';
    addresses?: MergeAddresses;
  }): Promise<LinkView>;
  acceptOffer(args: {
    policy: 'merge' | 'replace';
    addresses?: MergeAddresses;
  }): Promise<LinkView>;
  declineOffer(): Promise<LinkView>;
  approve(args: {
    rev: number;
    mergeRevision?: number;
    sas?: string;
    fingerprint?: string;
    addresses?: MergeAddresses;
  }): Promise<LinkView>;
  terms(args: {
    perms?: string[];
    history?: 'full' | 'none';
  }): Promise<LinkView>;
  cancel(): Promise<LinkView>;
  dismiss(): Promise<LinkView>;
  resume(args: { id: string }): Promise<LinkView>;
  resumeJoin(args: { id: string; code: string }): Promise<LinkView>;
  peers(
    args: {
      devices: Array<{ deviceId: string; name?: string; userId?: string }>;
      notes?: unknown;
    },
    context?: { client?: unknown },
  ): Promise<{ count: number }>;
  retryLink(args: { device: string }): Promise<{ sent: boolean }>;
  inbound(args: {
    from: string;
    kind: string;
    id: string;
    text?: string;
  }): Promise<void>;
}

interface PairingService {
  api: PairingApi;
  view(): LinkView;
  tick(now?: number): Promise<void>;
  recover(): Promise<void>;
  journal: Journal;
}

declare function createPairingService(options: PairingOptions): PairingService;

export {
  PeerLine,
  LinkView,
  MeshMessage,
  PairingOptions,
  PairingApi,
  PairingService,
  createPairingService,
};
