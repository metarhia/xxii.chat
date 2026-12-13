import type { IdentityApi, PublicIdentity } from './identity.js';
import type { IdentitySnapshot } from './identity.js';

type HintStatus = 'same' | 'new' | 'changed';

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface IdentityClient {
  state(): Promise<IdentitySnapshot>;
  ready(): Promise<IdentitySnapshot>;
  capabilities(): ReturnType<IdentityApi['capabilities']>;
  membership(): ReturnType<IdentityApi['membership']>;
  credential: IdentityApi['credential'];
  sign: IdentityApi['sign'];
  identity(): Promise<PublicIdentity | null>;
  sync(): Promise<{
    hint: HintStatus | 'none';
    identity: PublicIdentity | null;
  }>;
  reset(): Promise<{
    state: IdentitySnapshot;
    identity: PublicIdentity | null;
  }>;
  acceptDevice(deviceId: string): void;
}

declare const HINT_KEY: string;

declare function hintStatus(
  storage: StorageLike | null | undefined,
  deviceId: string,
): HintStatus;
declare function createIdentityClient(options: {
  api: IdentityApi;
  storage?: StorageLike | null;
}): IdentityClient;

export {
  HintStatus,
  StorageLike,
  IdentityClient,
  HINT_KEY,
  hintStatus,
  createIdentityClient,
};
