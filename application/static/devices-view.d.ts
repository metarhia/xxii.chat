import type { FileSettings } from './file-settings.js';
import type { MembershipSummary } from './identity.js';
import type { PublicIdentity } from './identity.js';

type Preset = 'interactive' | 'storage' | 'relay';

interface Overview {
  labels: Record<string, string>;
  peers: Array<{ deviceId: string; last: number }>;
  reachable: string[];
  quarantine: { wired: boolean; items: unknown[] };
  transfer: { phase: string; to: string } | null;
  leaves: Array<{ deviceId: string; time: number }>;
}

interface DeviceRow {
  deviceId: string;
  label: string;
  name: string;
  isRenamed: boolean;
  kind: string;
  perms: string[];
  preset: string;
  presetLabel: string;
  permsText: string;
  history: 'full' | 'none' | null;
  since: number;
  isThis: boolean;
  isAdmin: boolean;
  isLinked: boolean;
  isLeaving: boolean;
  lastSync: number;
  actions: {
    rename: boolean;
    permissions: boolean;
    revoke: boolean;
    transfer: boolean;
  };
}

interface DevicesInput {
  identity: PublicIdentity | null;
  membership: MembershipSummary | null;
  personal?: {
    state: string;
    sync?: { state: string; at: number; code?: string } | null;
  } | null;
  upstream?: { state: string; code?: string } | null;
  overview?: Partial<Overview>;
  files?: {
    state: string;
    settings: FileSettings;
    files?: { total: number; complete: number; pending: number };
  } | null;
}

interface DevicesFlags {
  isAdmin: boolean;
  administer: boolean;
  rename: boolean;
  transfer: boolean;
  unlink: boolean;
  pair: boolean;
}

interface Profile {
  id: 'full' | 'lightweight' | 'storage' | 'relay';
  label: string;
  note: string;
}

type DevicesModel =
  | { status: 'off' | 'error'; code: string }
  | { status: 'revoked'; code: string; userId: string }
  | {
      status: 'ready';
      userId: string;
      fingerprint: string[];
      head: string[];
      deviceId: string;
      gen: number;
      epoch: number;
      admin: DeviceRow | null;
      devices: DeviceRow[];
      count: number;
      revoked: number;
      can: DevicesFlags;
      conflict: { kind: string; title: string; text: string } | null;
      pending: string | null;
      recovery: { registered: boolean; warning: string; canSetup: boolean };
      sync: { state: string; text: string; at: number };
      profile: { current: Profile | null; choices: Profile[] };
      storage: {
        modes: Array<{ id: string; label: string }>;
        mode: string;
        available: boolean;
        selected: string[];
        recordings: boolean;
        limit: number;
        files: { total: number; complete: number; pending: number } | null;
      };
      quarantine: Overview['quarantine'];
      transfer: Overview['transfer'];
      leaves: Array<{ deviceId: string; time: number; label: string }>;
      unlinkNote: string;
      enrolled: PublicIdentity['enrolled'];
    };

declare const CHANGEABLE: Preset[];
declare const STORAGE_MODES: Array<{ id: string; label: string }>;
declare const UNLINK_LINES: string[];
declare const ADMIN_UNLINK_NOTE: string;
declare const HELD_NOTE: string;
declare function heldLines(found: {
  kind: string;
  summary: string | null;
  author: { name: string | null; deviceId: string };
  claimed: { time: number | null };
  reason: string;
}): string[];
declare function isDestructiveKind(kind: string): boolean;
declare const REVOKE_REASONS: Array<{ value: string; label: string }>;
declare const REDUCE_TEXT: string;
declare function presetLabel(preset: string): string;
declare function presetNote(preset: string): string;
declare function permsText(perms: string[]): string;
declare function permsOf(preset: Preset): string[];
declare function fingerprintText(rows: string[]): string;
declare function reducesReadAccess(before: string[], after: string[]): boolean;
declare function permissionsImpact(before: string[], preset: Preset): string[];
declare function revokeLines(name: string): string[];
declare function labelOf(
  device: { deviceId: string; name: string },
  labels?: Record<string, string>,
): string;
declare function buildDevicesModel(input: DevicesInput): DevicesModel;

export {
  Preset,
  Overview,
  DeviceRow,
  DevicesInput,
  DevicesFlags,
  DevicesModel,
  CHANGEABLE,
  STORAGE_MODES,
  UNLINK_LINES,
  ADMIN_UNLINK_NOTE,
  HELD_NOTE,
  heldLines,
  isDestructiveKind,
  REVOKE_REASONS,
  REDUCE_TEXT,
  presetLabel,
  presetNote,
  permsText,
  permsOf,
  fingerprintText,
  reducesReadAccess,
  permissionsImpact,
  revokeLines,
  labelOf,
  buildDevicesModel,
};
