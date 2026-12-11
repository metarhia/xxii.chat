import type { SettingsProfile } from './settings-profile.js';

declare const EVENTS: Array<[string, string]>;
declare function errorText(error: unknown): string;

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

export {
  EVENTS,
  errorText,
  DevicesControllerOptions,
  DevicesController,
  createDevicesController,
};
