interface DraftInput {
  text?: string;
  mentions?: Array<[string, string]>;
  reply?: string;
  files?: Array<{ id: string; name?: string }>;
}

interface DraftVersion {
  v: number;
  at: number;
  text: string;
  mentions: Array<[string, string]>;
  reply: string;
  files: Array<{ id: string; name?: string }>;
  seen: Record<string, number>;
  cleared: boolean;
}

interface DraftEntry extends DraftVersion {
  device: string;
}

interface DraftResolution {
  current: DraftEntry | null;
  conflicts: DraftEntry[];
}

declare const MAX_TEXT: number;
declare const PREFIX: string;
declare const DEVICE: RegExp;

declare function isVersion(value: unknown): boolean;
declare function isDraftSeed(value: unknown): boolean;
declare function fieldOf(device: string): string;
declare function versionsOf(value: unknown): DraftEntry[];
declare function supersedes(newer: DraftEntry, older: DraftEntry): boolean;
declare function headsOf(versions: DraftEntry[]): DraftEntry[];
declare function resolveDraft(value: unknown): DraftResolution;
declare function editDraft(
  value: unknown,
  device: string,
  input: DraftInput,
  now: number,
): Record<string, DraftVersion>;
declare function clearDraft(
  value: unknown,
  device: string,
  now: number,
): Record<string, DraftVersion>;
declare function resolveWith(
  value: unknown,
  device: string,
  chosen: DraftInput,
  now: number,
): Record<string, DraftVersion>;
export {
  DraftInput,
  DraftVersion,
  DraftEntry,
  DraftResolution,
  MAX_TEXT,
  PREFIX,
  DEVICE,
  isVersion,
  isDraftSeed,
  fieldOf,
  versionsOf,
  supersedes,
  headsOf,
  resolveDraft,
  editDraft,
  clearDraft,
  resolveWith,
};
