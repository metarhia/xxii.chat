import type { DirectService } from './direct-service.js';
import type { Meta } from './quarantine.js';
import type { IdentityService } from './identity.js';
import type { Overview } from './devices-view.js';

interface DeviceSettingsOptions {
  identity: Pick<IdentityService, 'use' | 'useMembership'> & {
    api: { identity(): Promise<{ userId: string; deviceId: string } | null> };
  };
  personal: {
    state(): { state: string };
    active(): {
      peers: { state(): Array<{ deviceId: string; last: number }> };
      store: {
        scope: string;
        held(): Meta[];
        outbox: { get(opId: string): { state: string } | null };
        inspect(id: string): Promise<Record<string, unknown>>;
        discard(id: string): Promise<Record<string, unknown>>;
        reapply(
          id: string,
          confirm: { user: boolean; destructive: boolean },
        ): Promise<{ ok: boolean; code?: string; opId?: string }>;
      };
      sync: { kick(): unknown } | null;
    } | null;
    api: {
      query(args: { entity: string; limit?: number; after?: string }): Promise<{
        items: Array<{ id: string; value: unknown }>;
        next?: string | null;
      }>;
      mutate(
        args:
          | {
              entity: string;
              target: string;
              fields: Record<string, unknown>;
            }
          | { batch: unknown[] },
      ): Promise<{ opId: string }>;
    };
  };
  pause?: (ms: number) => Promise<void>;
  onChanged?: () => Promise<void>;
  direct?: Pick<DirectService, 'active'> | null;
  now?: () => number;
  report?: (error: Error) => void;
}

interface TransferView {
  outgoing: {
    phase: string;
    to: string | null;
    transfer: string | null;
    accepted: boolean;
  } | null;
  incoming: { transfer: string; from: string } | null;
}

interface DeviceSettingsApi {
  overview(): Promise<
    Pick<Overview, 'labels' | 'peers' | 'quarantine'> & {
      transfer: TransferView | null;
      leaves: Array<{ deviceId: string; userId: string; time: number }>;
    }
  >;
  rename(args: {
    deviceId: string;
    name: string;
  }): Promise<{ deviceId: string; name: string }>;
  permissions(args: {
    deviceId: string;
    preset: string;
  }): Promise<{ eventId: string; status: string; rotated: boolean }>;
  recoveryPrepare(): Promise<{ package: string; fingerprint: string }>;
  recoveryRegister(args: {
    package: string;
  }): Promise<{ fingerprint: string; status: string }>;
  recoveryVerify(args: { package: string }): Promise<{
    fingerprint: string;
    registered: boolean;
    matchesSign: boolean;
    matchesEnc: boolean;
    serial: number | null;
    isValid: boolean;
  }>;
  transferPropose(args: {
    to: string;
  }): Promise<{ transfer: string; to: string }>;
  transferAccept(args: { transfer: string }): Promise<{ transfer: string }>;
  transferComplete(): Promise<{ phase: string; eventId?: string }>;
  transferCancel(): Promise<{ phase: string }>;
  leave(): Promise<{ requested: boolean; delivered: boolean }>;
  leaveDismiss(args: { deviceId: string }): Promise<{ deviceId: string }>;
  retire(): Promise<{ retired: number; kept: number }>;
  heldInspect(args: {
    id: string;
    scope?: string;
  }): Promise<Record<string, unknown>>;
  heldDiscard(args: {
    id: string;
    scope?: string;
  }): Promise<Record<string, unknown>>;
  heldReapply(args: {
    id: string;
    scope?: string;
    destructive?: boolean;
  }): Promise<{ ok: true; opId: string }>;
}

declare const LABELS: string;
declare const TRANSFERS: string;
declare const CHANGEABLE: string[];
declare function createDeviceSettings(options: DeviceSettingsOptions): {
  api: DeviceSettingsApi;
};

export {
  DeviceSettingsOptions,
  TransferView,
  DeviceSettingsApi,
  LABELS,
  TRANSFERS,
  CHANGEABLE,
  createDeviceSettings,
};
