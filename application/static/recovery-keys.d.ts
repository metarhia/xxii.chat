import type { KeyPair } from './suite.js';

interface RecoveryKeys {
  sign: KeyPair;
  enc: KeyPair;
}

interface RecoveryPayload {
  sign: string;
  enc: string | null;
}

declare const SECRET_BYTES: number;

declare function deriveKeys(secret: Uint8Array): Promise<RecoveryKeys>;
declare function payloadOf(
  keys: RecoveryKeys,
  withEnc?: boolean,
): RecoveryPayload;
declare function createCredential(): Promise<{
  secret: Uint8Array;
  keys: RecoveryKeys;
}>;

export {
  RecoveryKeys,
  RecoveryPayload,
  SECRET_BYTES,
  deriveKeys,
  payloadOf,
  createCredential,
};
