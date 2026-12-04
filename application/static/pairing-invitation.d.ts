type PairingMethod = 'qr' | 'link' | 'code' | 'fingerprint';
type InvitePreset = 'interactive' | 'storage' | 'relay';
type InviteHistory = 'full' | 'none';

interface Invitation {
  v: number;
  method: PairingMethod;
  id: string;
  user: string;
  admin: string;
  head: string;
  origin: string;
  exp: number;
  preset: InvitePreset;
  history: InviteHistory;
  secret: string | null;
}

interface InvitationOptions {
  method: PairingMethod;
  user: string;
  admin: string;
  head: string;
  origin: string;
  ttl?: number;
  now?: number;
  preset?: InvitePreset;
  history?: InviteHistory;
  id?: string;
  random?: (length: number) => Uint8Array;
}

interface CodeTarget {
  v: number;
  method: 'code' | 'fingerprint';
  origin: string;
}

declare const VERSION: number;
declare const DEFAULT_TTL_MS: number;
declare const MIN_TTL_MS: number;
declare const MAX_TTL_MS: number;
declare const SECRET_BYTES: number;
declare const CODE_DIGITS: number;
declare const METHODS: PairingMethod[];
declare const SECRET_METHODS: PairingMethod[];
declare const PRESETS: InvitePreset[];

declare function isSecretMethod(method: string): boolean;
declare function isOrigin(text: unknown): boolean;
declare function checkInvitation(invite: Invitation, now?: number): Invitation;
declare function createInvitation(options: InvitationOptions): Invitation;
declare function encodeInvitation(invite: Invitation): string;
declare function parseInvitation(text: string, now?: number): Invitation;
declare function invitationLink(invite: Invitation): string;
declare function parseInvitationLink(
  text: string,
  options?: { origin?: string; now?: number },
): Invitation;
declare function linkFragment(text: string): string;
declare function createCode(random?: (length: number) => Uint8Array): string;
declare function formatCode(code: string): string;
declare function isCode(code: unknown): boolean;
declare function parseCode(text: string): string;
declare function codeTarget(options: {
  origin: string;
  method?: 'code' | 'fingerprint';
}): CodeTarget;

export {
  PairingMethod,
  InvitePreset,
  InviteHistory,
  Invitation,
  InvitationOptions,
  CodeTarget,
  VERSION,
  DEFAULT_TTL_MS,
  MIN_TTL_MS,
  MAX_TTL_MS,
  SECRET_BYTES,
  CODE_DIGITS,
  METHODS,
  SECRET_METHODS,
  PRESETS,
  isSecretMethod,
  isOrigin,
  checkInvitation,
  createInvitation,
  encodeInvitation,
  parseInvitation,
  invitationLink,
  parseInvitationLink,
  linkFragment,
  createCode,
  formatCode,
  isCode,
  parseCode,
  codeTarget,
};
