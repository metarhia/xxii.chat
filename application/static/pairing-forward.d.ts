import type { KeyPair } from './suite.js';
import type { DeviceBody, DeviceRecord } from './identity-records.js';
import type { MembershipState } from './membership.js';
import type { Invitation } from './pairing-invitation.js';
import type { Step } from './pairing-session.js';

declare function createRequest(options: {
  invite: Invitation;
  first: string;
  via: string;
  signPrivate: CryptoKey;
  admin: DeviceBody;
  now?: number;
}): Promise<string>;
declare function openRequest(options: {
  text: string;
  state: MembershipState;
  encKeys: KeyPair;
  descriptor: DeviceRecord;
  signPrivate: CryptoKey;
  now?: number;
}): Promise<Step & { via: string }>;

export { createRequest, openRequest };
