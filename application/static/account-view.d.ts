import type { AccountState, DeviceKind } from './account-list.js';

interface AccountDevice {
  deviceId: string;
  name: string;
  kind: DeviceKind;
  admin: boolean;
  /** The period in which the device was added. */
  since: number;
}

interface AccountView {
  userId: string;
  head: string;
  seq: number;
  number: number;
  admin: string;
  /** Present devices, in the order they were added. */
  devices: AccountDevice[];
  removed: string[];
  /** False while only the throwaway key of the genesis can recover. */
  recovery: { registered: boolean };
}

type AccountSummary =
  | { state: 'off' | 'error' | 'starting'; code: string }
  | ({ state: 'ready'; code: string } & AccountView);

interface AccountTexts {
  texts(): string[];
  state(): AccountState;
}

declare function isRegistered(store: AccountTexts): Promise<boolean>;
declare function viewOf(store: AccountTexts): Promise<AccountView>;

export { AccountDevice, AccountView, AccountSummary, AccountTexts };
export { isRegistered, viewOf };
