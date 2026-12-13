import type { Principal, Proof } from './auth.js';
import type { DeviceRecord } from './identity-records.js';
import type { MembershipCache } from './membership-cache.js';
import type { MembershipStore } from './membership-store.js';

interface Credential {
  v: number;
  descriptor: DeviceRecord;
  head: string;
  gen: number;
  seq: number;
  proof: Proof;
}

type SessionRole = 'initiator' | 'responder';

interface HandshakePeer {
  key: CryptoKey;
  fingerprint: string;
  algorithm: string;
  credential: unknown;
  audience: string;
  binding: string;
  role: SessionRole;
}

interface HandshakeEndpoint {
  state: string;
  id?: string;
  peer?: { fingerprint: string; verified: boolean } | null;
}

interface HandshakeSource {
  credential(): Promise<Credential>;
  sign(args: { data: string }): Promise<{ signature: string }>;
}

interface HandshakeIdentity {
  publicKey: CryptoKey;
  sign(data: Uint8Array): Promise<Uint8Array>;
  credential: Credential;
}

interface PeerExpected {
  deviceId?: string;
  userId?: string;
}

interface PeerVerifier {
  verify(peer: HandshakePeer): Promise<boolean>;
  take(endpoint: HandshakeEndpoint | null | undefined): Principal | null;
  reset(): void;
}

declare const VERSION: number;
declare const CREDENTIAL_MAX_BYTES: number;
declare const SIGN_LABELS: string[];
declare const HASH_BYTES: number;
declare const VERIFY_MS: number;

declare function isHandshakeInput(bytes: unknown): boolean;
declare function createCredential(options: {
  store: MembershipStore;
  deviceId: string;
  descriptor: DeviceRecord;
  genesis: string;
}): Promise<Credential>;
declare function readCredential(value: unknown): Credential;
declare function handshakeIdentity(
  source: HandshakeSource,
): () => Promise<HandshakeIdentity>;
declare function createPeerVerifier(options: {
  deviceId: string;
  remote: string;
  role: SessionRole;
  cache: MembershipCache;
  expected: () => PeerExpected | Promise<PeerExpected>;
  timeout?: number;
  report?: (error: Error) => void;
}): PeerVerifier;

export {
  Credential,
  SessionRole,
  HandshakePeer,
  HandshakeEndpoint,
  HandshakeSource,
  HandshakeIdentity,
  PeerExpected,
  PeerVerifier,
  VERSION,
  CREDENTIAL_MAX_BYTES,
  SIGN_LABELS,
  HASH_BYTES,
  VERIFY_MS,
  isHandshakeInput,
  createCredential,
  readCredential,
  handshakeIdentity,
  createPeerVerifier,
};
