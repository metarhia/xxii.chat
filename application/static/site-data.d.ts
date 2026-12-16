interface SiteDataFailure {
  part: string;
  error: Error;
}

export function clearSiteData(
  scope?: typeof globalThis,
): Promise<SiteDataFailure[]>;
export function announceCleared(): void;
export function onCleared(run: () => void): void;
