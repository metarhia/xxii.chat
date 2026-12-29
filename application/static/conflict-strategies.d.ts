type ConflictStrategyName =
  | 'manual'
  | 'prefer-local'
  | 'prefer-remote'
  | 'prefer-authority'
  | 'keep-both'
  | 'custom';

interface ConflictChoice {
  strategy: ConflictStrategyName;
  resolver?: string;
}

interface ConflictHeadView {
  revision: string;
  origin: 'local' | 'remote' | 'unknown';
  deleted: boolean;
  value: unknown;
}

interface ConflictView {
  id: string;
  entity: string;
  scope: string;
  key: string;
  reason: '' | 'conflict' | 'missing' | 'ambiguous' | 'unrelated' | 'limit';
  stale: boolean;
  kept: boolean;
  since: number | null;
  heads: ConflictHeadView[];
  base: { revision: string; value: unknown } | null;
  merged: unknown;
  paths: string[][];
}

interface OfferContext {
  hasAuthority: boolean;
  isAuthority: boolean;
  resolvers: readonly string[];
}

export const PREFIX: string;
export const STRATEGIES: readonly ConflictStrategyName[];
export const LABELS: Record<ConflictStrategyName, string>;
export const REASONS: Record<ConflictView['reason'], string>;
export const ORIGINS: Record<ConflictHeadView['origin'], string>;
export const CHANGED: string;
export function labelOf(choice: ConflictChoice): string;
export function preferenceKey(entity: string): string;
export function parsePreference(text: unknown): ConflictChoice | null;
export function formatPreference(choice: ConflictChoice): string;
export function offeredStrategies(
  conflict: ConflictView,
  context: OfferContext,
): ConflictChoice[];
export function isOffered(
  offered: readonly ConflictChoice[],
  choice: ConflictChoice,
): boolean;
export function planFor(
  saved: ConflictChoice | null,
  conflict: ConflictView,
  offered: readonly ConflictChoice[],
): ConflictChoice | null;
export function isChanged(error: { code?: string; message?: string }): boolean;
export function conflictText(error: {
  code?: string;
  changed?: boolean;
}): string;
export function pathText(path: readonly string[]): string;
