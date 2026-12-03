import type { Limits, Quarantine } from './quarantine.js';
import type { StateFiles } from './protected-storage.js';

interface QuarantineStore {
  quarantine: Quarantine;
  save(): Promise<void>;
}

declare const FILE: string;

declare function openQuarantine(
  state: StateFiles,
  options?: { limits?: Partial<Limits> },
): Promise<QuarantineStore>;

export { QuarantineStore, FILE, openQuarantine };
