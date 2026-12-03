declare function canScan(): boolean;
declare function startScan(
  video: HTMLVideoElement,
  onText: (text: string) => void,
  signal: AbortSignal,
): Promise<void>;

export { canScan, startScan };
