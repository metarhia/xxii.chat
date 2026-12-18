import type { DevicesModel } from './devices-view.js';
import type { DeviceEvent } from './devices-events.js';
import type { BackupDevice } from './account-recovery.js';

interface DevicesNotice {
  kind: 'info' | 'error';
  text: string;
  retry?: boolean;
}

interface RecoveryFlow {
  step: 'show';
  package: string;
  saved?: boolean;
  busy?: boolean;
}

interface RecoveryRequest {
  bundle: File | null;
  userId: string;
  credential: string;
}

interface BackupReview {
  request: RecoveryRequest;
  userId: string;
  devices: BackupDevice[];
  fresh: boolean;
}

interface SettingsDevices extends HTMLElement {
  update(
    model: DevicesModel | null,
    events: DeviceEvent[],
    flow: RecoveryFlow | null,
  ): void;
  set notice(value: DevicesNotice | null);
  set backup(value: BackupReview);
  paint(): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-settings-devices': SettingsDevices;
  }
}

export { DevicesNotice, RecoveryFlow, RecoveryRequest, BackupReview };
export { SettingsDevices };
