interface SiteDataFailure {
  part: string;
  error: Error;
}

export function clearSiteData(
  scope?: typeof globalThis,
): Promise<SiteDataFailure[]>;
/** The name of a part that could not be cleared. */
export function partText(part: string): string;
export function partsText(failed: readonly SiteDataFailure[]): string;
export function announceCleared(): void;
export function onCleared(run: () => void): void;
