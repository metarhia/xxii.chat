declare function scanPhoto(file: File): Promise<string | null>;
declare function startScan(
  video: HTMLVideoElement,
  onText: (text: string) => void,
  signal: AbortSignal,
): Promise<void>;

export { scanPhoto, startScan };
