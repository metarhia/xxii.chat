import type { IdentityService } from './identity.js';
import type { AccountWriter } from './account-writer.js';
import type { Overview } from './devices-view.js';

interface DeviceSettingsOptions {
  identity: Pick<IdentityService, 'use' | 'useAccount'> & {
    api: { identity(): Promise<{ userId: string; deviceId: string } | null> };
  };
  personal: {
    state(): { state: string };
    /** Sends the waiting changes now. */
    kick(): void;
    isPending(id: string): Promise<boolean>;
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
  writer: AccountWriter;
  pause?: (ms: number) => Promise<void>;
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
    Pick<Overview, 'labels'> & {
      transfer: TransferView | null;
      leaves: Array<{ deviceId: string; userId: string; time: number }>;
    }
  >;
  rename(args: {
    deviceId: string;
    name: string;
  }): Promise<{ deviceId: string; name: string }>;
  recoveryPrepare(): Promise<{ package: string; fingerprint: string }>;
  recoveryRegister(args: {
    package: string;
  }): Promise<{ fingerprint: string; eventId: string }>;
  recoveryVerify(args: { package: string }): Promise<{
    fingerprint: string;
    registered: boolean;
    matchesSign: boolean;
    matchesEnc: boolean;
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
}

declare function createDeviceSettings(options: DeviceSettingsOptions): {
  api: DeviceSettingsApi;
};

export {
  DeviceSettingsOptions,
  TransferView,
  DeviceSettingsApi,
  createDeviceSettings,
};
