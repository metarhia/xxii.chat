interface QrCode {
  version: number;
  mask: number;
  size: number;
  rows: Uint8Array[];
}

interface QrOptions {
  version?: number;
  mask?: number;
}

interface SvgOptions {
  margin?: number;
  label?: string;
}

declare const MIN_VERSION: number;
declare const MAX_VERSION: number;

declare function capacityOf(version: number): number;
declare function alignmentOf(version: number): number[];
declare function remainder(data: ArrayLike<number>, degree: number): Uint8Array;
declare function penaltyOf(dark: ArrayLike<ArrayLike<number>>): number;
declare function encodeQr(text: string, options?: QrOptions): QrCode;
declare function decodeQr(rows: Uint8Array[]): string | null;
declare function qrSvg(qr: QrCode, options?: SvgOptions): string;

export {
  QrCode,
  MIN_VERSION,
  MAX_VERSION,
  capacityOf,
  alignmentOf,
  remainder,
  penaltyOf,
  encodeQr,
  decodeQr,
  qrSvg,
};
