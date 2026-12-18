import type { IdentityService } from './identity.js';
import type { AccountDevice } from './account-list.js';

interface Written {
  action: 'add' | 'remove' | 'admin' | 'recovery';
  eventId: string;
  head: string;
}

interface AccountWriterOptions {
  identity: Pick<IdentityService, 'use' | 'useAccount'>;
  /** Sends events to the node; reads the list again before it rejects. */
  append(texts: string[]): Promise<{ head: string }>;
  onChanged?: () => Promise<void>;
}

interface AccountWriter {
  /** Sent again on a new head up to three times after `entry/prior`. */
  add(args: { device: AccountDevice; pop: string }): Promise<Written>;
  remove(args: { deviceId: string }): Promise<Written>;
  handOver(args: { to: string; pop: string }): Promise<Written>;
  /** The pop of this device for becoming the administrator. */
  consent(): Promise<string>;
  recovery(args: { payload: { sign: string; enc: string } }): Promise<Written>;
}

declare function createAccountWriter(
  options: AccountWriterOptions,
): AccountWriter;

export { Written, AccountWriterOptions, AccountWriter, createAccountWriter };
