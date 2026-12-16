import type { ConflictChoice } from './conflict-strategies.js';

interface ConflictPreferenceChange {
  entity: string;
  strategy: ConflictChoice['strategy'] | null;
  resolver?: string;
}

interface SettingsConflicts extends HTMLElement {
  set rows(value: { entity: string; saved: ConflictChoice }[]);
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-settings-conflicts': SettingsConflicts;
  }

  interface HTMLElementEventMap {
    'xxii-conflict-preference': CustomEvent<ConflictPreferenceChange>;
  }
}

export {};
