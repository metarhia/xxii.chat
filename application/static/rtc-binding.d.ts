import type { Fingerprints } from './peer-auth.js';

interface SignalMessage {
  protocol?: string;
  source?: string;
  target?: string;
  generation?: string;
  description?: { type: string; sdp: string };
}

interface FingerprintTracker {
  reset(): void;
  sent(message: SignalMessage): void;
  received(message: SignalMessage): void;
  read(): Fingerprints | null;
}

declare function fingerprintOf(sdp: unknown): string;
declare function createFingerprints(options: {
  localId: string;
  remoteId: string;
  role: 'offerer' | 'answerer';
}): FingerprintTracker;

export { SignalMessage, FingerprintTracker, fingerprintOf, createFingerprints };
