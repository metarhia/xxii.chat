import type { DevicesModel } from './devices-view.js';
import type { DeviceEvent } from './devices-events.js';

interface DevicesNotice {
  kind: 'info' | 'error';
  text: string;
}

interface RecoveryFlow {
  step: 'show';
  package: string;
  saved?: boolean;
  busy?: boolean;
}

interface SettingsDevices extends HTMLElement {
  update(
    model: DevicesModel | null,
    events: DeviceEvent[],
    drafts: unknown[],
    flow: RecoveryFlow | null,
  ): void;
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
