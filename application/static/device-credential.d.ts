import type { SignedIn } from './auth.js';
import type { AccountState } from './account-list.js';
import type { DeviceRecord } from './identity-records.js';
import type { HandshakePeer } from './peer-session.js';

interface Credential {
  v: number;
  descriptor: DeviceRecord;
  userId: string;
  seq: number;
  head: string;
  scope: string;
}

interface DevicePrincipal extends SignedIn {
  scope: string;
}

interface HandshakeSource {
  credential(args: { scope: string }): Promise<Credential>;
  sign(args: { data: string }): Promise<{ signature: string }>;
}

interface HandshakeIdentity {
  publicKey: CryptoKey;
  sign(data: Uint8Array): Promise<Uint8Array>;
  credential: Credential;
}

declare const CREDENTIAL_MAX_BYTES: number;

/** The credential of this device for a link of `scope`. */
declare function createCredential(options: {
  descriptor: DeviceRecord;
  state: { userId: string; seq: number; head: string };
  scope: string;
}): Credential;
declare function readCredential(value: unknown): Credential;
declare function handshakeIdentity(
  source: HandshakeSource,
  scope: string,
): () => Promise<HandshakeIdentity>;
/**
 * The check of a peer verifier for a device of an account: the credential
 * names the scope of the link and the device `remote`, the session key is
 * its key, and the account state from `accounts` holds it as a full device.
 * `accounts` throws for an account this device can not check.
 */
declare function deviceCheck(options: {
  remote: string;
  scope: string;
  accounts: (args: {
    userId: string;
    head: string;
    seq: number;
  }) => Promise<AccountState>;
  admits: (userId: string) => boolean | Promise<boolean>;
}): (peer: HandshakePeer, key: string) => Promise<DevicePrincipal>;

export {
  Credential,
  DevicePrincipal,
  HandshakeSource,
  HandshakeIdentity,
  CREDENTIAL_MAX_BYTES,
  createCredential,
  readCredential,
  handshakeIdentity,
  deviceCheck,
};
