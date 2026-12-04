interface SeenEntry {
  high: number;
  holes: number[];
}

interface Watermarks {
  note(deviceId: string, ctr: number): boolean;
  mark(deviceId: string): number;
  holes(deviceId: string): boolean;
  devices(): string[];
  export(): Record<string, SeenEntry>;
}

declare const MAX_HOLES: number;
declare const MAX_DEVICES: number;

declare function isCounter(value: unknown): boolean;
declare function createWatermarks(saved?: unknown): Watermarks;
declare function covers(
  nodes: Record<string, unknown> | undefined,
  names: string[],
  ctr: number,
): boolean;

export {
  SeenEntry,
  Watermarks,
  MAX_HOLES,
  MAX_DEVICES,
  isCounter,
  createWatermarks,
  covers,
};
