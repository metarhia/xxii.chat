import type { FileSettings } from './file-settings.js';
import type { PublicIdentity } from './identity.js';
import type { DeviceKind } from './account-list.js';
import type { AccountSummary } from './account-view.js';

interface Overview {
  labels: Record<string, string>;
  reachable: string[];
  transfer: { phase: string; to: string } | null;
  leaves: Array<{ deviceId: string; time: number }>;
}

interface DeviceRow {
  deviceId: string;
  label: string;
  name: string;
  isRenamed: boolean;
  kind: DeviceKind;
  kindLabel: string;
  since: number;
  isThis: boolean;
  isAdmin: boolean;
  isLinked: boolean;
  isLeaving: boolean;
  actions: {
    rename: boolean;
    remove: boolean;
    transfer: boolean;
  };
}

interface DevicesInput {
  identity: PublicIdentity | null;
  membership: AccountSummary | null;
  /** `ready`, `reading`, `failed` with `code`, or `off`. */
  personal?: { state: string; code?: string } | null;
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
  id: 'full' | 'lightweight' | 'local' | 'storage';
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
      admin: DeviceRow | null;
      devices: DeviceRow[];
      count: number;
      removed: number;
      can: DevicesFlags;
      pending: string | null;
      recovery: { registered: boolean; warning: string; canSetup: boolean };
      sync: { state: string; text: string };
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
      transfer: Overview['transfer'];
      leaves: Array<{ deviceId: string; time: number; label: string }>;
      unlinkNote: string;
      enrolled: PublicIdentity['enrolled'];
    };

declare function unlinkLines(): string[];
declare function kindLabel(kind: string): string;
declare function removeLines(name: string): string[];
declare function lostText(changes: string[]): string;

interface Reminder {
  started: boolean;
  later: number;
  until: number;
}

declare const REMINDER_KEY: string;
declare function reminderOf(found: unknown): Reminder;
declare function putOff(reminder: Reminder, now: number): Reminder;
declare function needsRecovery(
  model: DevicesModel | null,
  reminder: Reminder,
  now: number,
): boolean;
declare function labelOf(
  device: { deviceId: string; name: string },
  labels?: Record<string, string>,
): string;
declare function buildDevicesModel(input: DevicesInput): DevicesModel;

export {
  Overview,
  DeviceRow,
  DevicesInput,
  DevicesFlags,
  DevicesModel,
  unlinkLines,
  kindLabel,
  removeLines,
  lostText,
  Reminder,
  REMINDER_KEY,
  reminderOf,
  putOff,
  needsRecovery,
  labelOf,
  buildDevicesModel,
};
