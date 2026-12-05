import type { MembershipState } from './membership.js';

type Perm =
  | 'read-direct'
  | 'read-personal'
  | 'receive-call'
  | 'relay'
  | 'send-message'
  | 'store-ciphertext'
  | 'write-personal';

type PresetName = 'interactive' | 'storage' | 'relay' | 'administrator';

type Capability =
  | 'read-personal'
  | 'write-personal'
  | 'read-files'
  | 'write-files'
  | 'read-direct'
  | 'send-message'
  | 'receive-key-personal'
  | 'receive-key-direct'
  | 'receive-call'
  | 'store-ciphertext'
  | 'relay';

type Scope =
  | { class: 'personal'; userId: string }
  | { class: 'files'; userId: string }
  | { class: 'direct'; conversation: string };

interface DeviceCapabilities {
  active: boolean;
  admin: boolean;
  perms: string[];
  preset: PresetName | 'custom';
  plaintext: boolean;
}

declare const PERMS: Perm[];
declare const READ_PERMS: Perm[];
declare const PRESETS: Map<string, string[]>;

declare function isPerms(perms: unknown): boolean;
declare function checkPerms(perms: unknown, code?: string): string[];
declare function normalizePerms(perms: string[]): string[];
declare function presetPerms(name: PresetName): string[];
declare function presetOf(perms: string[]): PresetName | 'custom';
declare function reducesRead(before: string[], after: string[]): boolean;
declare function can(
  state: MembershipState,
  deviceId: string,
  capability: Capability | string,
  scope?: Scope,
): boolean;
declare function isAdmin(state: MembershipState, deviceId: string): boolean;
declare function canAdminister(
  state: MembershipState,
  deviceId: string,
  mutable?: boolean,
): boolean;
declare function canFiles(
  state: MembershipState,
  deviceId: string,
  scope: Scope | undefined,
  mode: 'read' | 'write' | 'store',
): boolean;
declare function assertCan(
  state: MembershipState,
  deviceId: string,
  capability: Capability | string,
  scope?: Scope,
): void;
declare function mayReceiveKeys(
  state: MembershipState,
  deviceId: string,
  scope: Scope,
): boolean;
declare function mayDecrypt(
  state: MembershipState,
  deviceId: string,
  scope: Scope,
  hasKey: boolean,
): boolean;
declare function capabilitiesOf(
  state: MembershipState,
  deviceId: string,
): DeviceCapabilities;

export {
  Perm,
  PresetName,
  Capability,
  Scope,
  DeviceCapabilities,
  PERMS,
  READ_PERMS,
  PRESETS,
  isPerms,
  checkPerms,
  normalizePerms,
  presetPerms,
  presetOf,
  reducesRead,
  can,
  isAdmin,
  canAdminister,
  assertCan,
  canFiles,
  mayReceiveKeys,
  mayDecrypt,
  capabilitiesOf,
};
