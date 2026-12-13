import type { ConflictChoice } from './conflict-strategies.js';
import type { ConflictDescription } from './conflict-service.js';

interface ConflictSubmission extends ConflictChoice {
  remember: boolean;
  value?: unknown;
  prefer?: string;
}

interface ConflictDialog extends HTMLElement {
  readonly id: string;
  show(description: ConflictDescription, note?: string): void;
  set error(text: string);
  set busy(value: boolean);
  close(): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-conflict': ConflictDialog;
  }

  interface HTMLElementEventMap {
    'xxii-conflict-choice': CustomEvent<ConflictSubmission>;
    'xxii-conflict-later': CustomEvent<{ id: string }>;
  }
}

export function createConflictDialog(): ConflictDialog;
export function valueText(value: unknown): string;
export function labelOf(choice: ConflictChoice): string;
export function needsVersion(
  conflict: { heads: { origin: string }[] },
  strategy: string | undefined,
): boolean;
