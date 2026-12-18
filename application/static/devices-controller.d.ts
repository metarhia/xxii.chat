import type { SettingsProfile } from './settings-profile.js';

interface DevicesControllerOptions {
  api: Record<string, any>;
  identity: Record<string, any>;
  copy(text: string, notice?: string): void;
  notify(text: string): void;
  ask(options: {
    title: string;
    lines: string[];
    action: string;
  }): Promise<boolean>;
  openPairing(mode: 'link' | 'join'): unknown;
  resetIdentity(): Promise<unknown>;
  storage?: Storage | null;
  now?: () => number;
  changed?(model: unknown): void;
}

interface DevicesController {
  start(): void;
  show(element: HTMLElement, profile: SettingsProfile): void;
  refresh(): Promise<unknown>;
  model(): unknown;
}

declare function createDevicesController(
  options: DevicesControllerOptions,
): DevicesController;

export { DevicesControllerOptions, DevicesController, createDevicesController };
