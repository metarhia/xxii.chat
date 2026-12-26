type DeviceKind =
  'full' | 'storage' | 'desktop' | 'mobile' | 'tablet' | 'server';

interface DeviceBody {
  v: number;
  deviceId: string;
  sign: string;
  enc: string;
  name: string;
  kind: DeviceKind;
}

interface DeviceRecord extends DeviceBody {
  sig: string;
}

interface DeviceInput {
  signPublic: Uint8Array;
  encPublic: Uint8Array;
  name: string;
  kind: DeviceKind;
}

declare function bodyOf(
  record: Record<string, unknown>,
): Record<string, unknown>;

declare function describeDevice(input: DeviceInput): Promise<DeviceBody>;
/** "Firefox on Linux" from a user agent, for the account list. */
declare function deviceName(userAgent?: string): string;
declare function signDescriptor(
  body: DeviceBody,
  signPrivate: CryptoKey,
): Promise<DeviceRecord>;
declare function readDescriptor(
  input: string | Uint8Array | object,
): Promise<{ record: DeviceRecord; body: DeviceBody; deviceId: string }>;
declare function toRecord(
  input: string | Uint8Array | object,
  maxBytes: number,
): object;

export {
  DeviceKind,
  DeviceBody,
  DeviceRecord,
  DeviceInput,
  toRecord,
  bodyOf,
  describeDevice,
  deviceName,
  signDescriptor,
  readDescriptor,
};
