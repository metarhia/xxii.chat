import type { DevicesModel } from './devices-view.js';
import type { DeviceEvent } from './devices-events.js';

interface DevicesNotice {
  kind: 'info' | 'error';
  text: string;
}

interface RecoveryFlow {
  step: 'show' | 'done';
  package: string;
  fingerprint: string;
  saved?: boolean;
}

interface SettingsDevices extends HTMLElement {
  set model(value: DevicesModel | null);
  set events(value: DeviceEvent[]);
  set flow(value: RecoveryFlow | null);
  set notice(value: DevicesNotice | null);
  readonly isEditing: boolean;
  paint(): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-settings-devices': SettingsDevices;
  }
}

export { DevicesNotice, RecoveryFlow, SettingsDevices };
