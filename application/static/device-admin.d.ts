import type { Entry } from './checkpoint.js';
import type { IdentityService } from './identity.js';

declare const REASONS: string[];

interface DeviceAdmin {
  revoke(args: {
    deviceId: string;
    reason?: 'lost' | 'compromised' | 'retired' | 'other';
  }): Promise<{
    eventId: string;
    head: string;
    status: string;
    checkpoints: number;
  }>;
  compact(): Promise<{
    checkpoints: number;
    pruned: Array<{ scope: string; horizon: number; bytes: number }>;
  }>;
}

declare function createDeviceAdmin(options: {
  identity: Pick<IdentityService, 'use' | 'useMembership'> & {
    api: { identity(): Promise<{ userId: string; deviceId: string }> };
  };
  targets?: (options?: { revoking?: string }) => Promise<
    Array<{
      scope: string;
      entries: Entry[];
      publish(eventId: string, entries: Entry[]): Promise<void>;
    }>
  >;
  prune?: (args: {
    scope: string;
  }) => Promise<{ horizon: number; bytes: number }>;
  onChanged?: () => Promise<unknown>;
  now?: () => number;
}): DeviceAdmin;

export { REASONS, DeviceAdmin, createDeviceAdmin };
