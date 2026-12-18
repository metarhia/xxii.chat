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

interface PeerVerifier {
  verify(peer: HandshakePeer): Promise<boolean>;
  take(
    endpoint: HandshakeEndpoint | null | undefined,
  ): Readonly<Record<string, unknown>> | null;
  reset(): void;
}

declare const SIGN_LABELS: string[];
declare const HASH_BYTES: number;
declare const VERIFY_MS: number;
declare const ALGORITHM: string;

declare function isHandshakeInput(bytes: unknown): boolean;
/**
 * Checks the role, audience, DTLS binding and key algorithm of a peer, then
 * asks `check` with the raw public key of the session; what `check` returns
 * becomes the principal of the established session, with its `sessionId`.
 */
declare function createPeerVerifier(options: {
  deviceId: string;
  remote: string;
  role: SessionRole;
  check: (peer: HandshakePeer, key: string) => Promise<object>;
  timeout?: number;
  report?: (error: Error) => void;
}): PeerVerifier;

export {
  SessionRole,
  HandshakePeer,
  HandshakeEndpoint,
  PeerVerifier,
  SIGN_LABELS,
  HASH_BYTES,
  VERIFY_MS,
  ALGORITHM,
  isHandshakeInput,
  createPeerVerifier,
};
