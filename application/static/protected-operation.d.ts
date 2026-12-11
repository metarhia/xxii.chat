import type { Keyring, KeyRef } from './keyring.js';
import type { MembershipState } from './membership.js';
import type { VerifiedOperation } from './operation-auth.js';
import type { ResolveStore } from './key-envelopes.js';

type Disposition = 'reject' | 'defer' | 'quarantine';

interface OperationHeader {
  v: number;
  scope: string;
  userId: string;
  deviceId: string;
  membershipHead: string;
  keyEpoch: number;
  keyId: string;
  opId: string;
  ctr: number;
  type: string;
  deps: string[];
  salt: string;
}

interface ParsedOperation {
  record: OperationHeader & { ct: string; sig: string };
  header: OperationHeader;
  ct: Uint8Array;
  sig: string;
  key: string;
}

interface SealedOperation {
  text: string;
  header: OperationHeader;
  opId: string;
  key: string;
  digest: string;
}

interface SealOptions {
  keyring: Keyring;
  scope: string;
  state: MembershipState;
  deviceId: string;
  signPrivate: CryptoKey;
  type: string;
  plaintext: Uint8Array;
  ctr: number;
  deps?: string[];
  opId?: string;
  salt?: Uint8Array;
  ref?: KeyRef;
}

type Validator = (input: {
  plaintext: Uint8Array;
  header: OperationHeader;
  sender: VerifiedOperation;
}) => boolean | string | Promise<boolean | string>;

interface OpenOptions {
  text: string;
  resolve: ResolveStore;
  keyring: Keyring;
  validate: Validator;
  local?: { userId: string; deviceId: string };
  certified?: (
    header: OperationHeader,
    digest: string,
  ) => boolean | Promise<boolean>;
}

type OpenResult =
  | {
      ok: true;
      header: OperationHeader;
      plaintext: Uint8Array;
      key: string;
      sender: VerifiedOperation;
    }
  | {
      ok: false;
      code: string;
      disposition: Disposition;
      reason: string | null;
      authentic: boolean;
    };

declare const VERSION: number;
declare const HEADER_MAX_BYTES: number;
declare const CT_MAX_BYTES: number;
declare const PLAINTEXT_MAX_BYTES: number;
declare const MAX_DEPS: number;
declare const REFUSALS: Map<string, Disposition>;

declare function readOperation(text: string): ParsedOperation;
declare function digestOf(text: string): Promise<string>;
declare function headerHash(header: OperationHeader): Promise<Uint8Array>;
declare function deriveOperation(
  contentKey: Uint8Array,
  header: OperationHeader,
): Promise<{ hash: Uint8Array; key: Uint8Array; nonce: Uint8Array }>;
declare function sealOperation(options: SealOptions): Promise<SealedOperation>;
declare function openOperation(options: OpenOptions): Promise<OpenResult>;

export {
  Disposition,
  OperationHeader,
  ParsedOperation,
  SealedOperation,
  SealOptions,
  Validator,
  OpenOptions,
  OpenResult,
  VERSION,
  HEADER_MAX_BYTES,
  CT_MAX_BYTES,
  PLAINTEXT_MAX_BYTES,
  MAX_DEPS,
  REFUSALS,
  readOperation,
  digestOf,
  headerHash,
  deriveOperation,
  sealOperation,
  openOperation,
};
