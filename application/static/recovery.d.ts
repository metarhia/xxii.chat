import type { AccountState } from './account-list.js';

interface RehearsalReport {
  fingerprint: string;
  registered: boolean;
  matchesSign: boolean;
  matchesEnc: boolean;
}

declare function fingerprintOf(signPublic: Uint8Array): Promise<string>;
declare function exportPackage(secret: Uint8Array): Promise<string>;
declare function importPackage(text: string): Promise<Uint8Array>;
declare function rehearse(
  packageText: string,
  state: AccountState,
  registered: boolean,
): Promise<RehearsalReport>;

export {
  RehearsalReport,
  fingerprintOf,
  exportPackage,
  importPackage,
  rehearse,
};
