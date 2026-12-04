import type { Principal } from './auth.js';
import type { MembershipCache } from './membership-cache.js';

interface Fingerprints {
  local: string;
  remote: string;
}

interface PeerRemote {
  exchange(args: { challenge: string }): Promise<{
    response: string;
    challenge: string;
  }>;
  finish(args: { response: string }): Promise<{ ok: boolean }>;
}

interface PeerExpected {
  deviceId?: string;
  userId?: string;
}

interface PeerAuth {
  readonly state:
    | 'idle'
    | 'running'
    | 'challenged'
    | 'authenticated'
    | 'failed';
  readonly principal: Principal | null;
  exchange(args: { challenge: string }): Promise<{
    response: string;
    challenge: string;
  }>;
  finish(args: { response: string }): Promise<{ ok: boolean }>;
  run(remote: PeerRemote): Promise<Principal>;
  reset(): void;
}

declare const TIMEOUT_MS: number;
declare const MAX_ATTEMPTS: number;

declare function createPeerAuth(options: {
  deviceId: string;
  authenticate(args: {
    challenge: string;
    expect: { audience?: string; binding?: Fingerprints };
  }): Promise<{ response: string }>;
  fingerprints(): Fingerprints | null;
  cache: MembershipCache;
  expected?: () => PeerExpected | Promise<PeerExpected>;
  now?: () => number;
  timeout?: number;
  attempts?: number;
}): PeerAuth;

export {
  Fingerprints,
  PeerRemote,
  PeerExpected,
  PeerAuth,
  TIMEOUT_MS,
  MAX_ATTEMPTS,
  createPeerAuth,
};
