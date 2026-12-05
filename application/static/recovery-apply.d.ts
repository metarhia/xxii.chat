import type { MembershipState } from './membership.js';
import type { OpenOptions, OperationHeader } from './protected-operation.js';
import type { Keyring } from './keyring.js';
import type { Quarantine } from './quarantine.js';

type Context = Omit<OpenOptions, 'text' | 'certified'>;

interface Description {
  kind: string;
  targets?: string[];
  conflicts?: string[];
  summary?: string;
  time?: number;
}

type Describe = (input: {
  plaintext: Uint8Array;
  header: OperationHeader;
}) => Description | Promise<Description>;

type ValidateInner = (input: {
  plaintext: Uint8Array;
  header: Partial<OperationHeader>;
  sender: { state: MembershipState; deviceId?: string };
}) => boolean | string | Promise<boolean | string>;

interface Original {
  scope: string;
  userId: string;
  deviceId: string;
  opId: string;
  digest: string;
}

interface Confirm {
  user?: boolean;
  destructive?: boolean;
}

interface Actor {
  deviceId: string;
  signPrivate: CryptoKey;
}

interface Inspection {
  ok: true;
  id: string;
  kind: string;
  targets: string[];
  conflicts: string[];
  summary: string | null;
  claimed: { time: number | null; trusted: false };
  origin: Readonly<Record<string, unknown>>;
  author: { deviceId: string; name: string | null };
  scope: string;
  reason: string;
  plaintext: Uint8Array;
}

interface Failure {
  ok: false;
  code: string;
  reason?: string | null;
}

interface Prepared {
  ok: true;
  duplicate: boolean;
  opId: string;
  text: string;
  digest: string;
}

interface ReapplyOptions {
  quarantine: Quarantine;
  id: string;
  context: Context;
  describe: Describe;
  rewrite: (input: {
    plaintext: Uint8Array;
    header: OperationHeader;
    opId: string;
  }) => Uint8Array | Promise<Uint8Array>;
  validateInner: ValidateInner;
  state: MembershipState;
  actor: Actor;
  keyring: Keyring;
  ctr: number | (() => number);
  confirm?: Confirm;
}

declare const VERSION: number;
declare const TYPE: string;
declare const DESTRUCTIVE: Set<string>;
declare const FORBIDDEN: Set<string>;

declare function recoveryOpIdOf(original: Original): Promise<string>;
declare function recoverySaltOf(original: Original): Promise<Uint8Array>;
declare function validateRecovery(
  input: {
    plaintext: Uint8Array;
    header: OperationHeader;
    sender: { state: MembershipState };
  },
  options: { validateInner: ValidateInner },
): Promise<true | string>;
declare function unwrapRecovery(opened: {
  header: OperationHeader;
  plaintext: Uint8Array;
}): { original: Original; reason: string; inner: Uint8Array };
declare function authorize(options: {
  header: OperationHeader;
  state: MembershipState;
  actor: string;
  confirm?: Confirm;
  kind: string;
}): string | null;
declare function inspectCandidate(options: {
  quarantine: Quarantine;
  id: string;
  context: Context;
  describe: Describe;
}): Promise<Inspection | Failure>;
declare function prepareReapply(
  options: ReapplyOptions,
): Promise<Prepared | Failure>;
declare function completeReapply(options: {
  quarantine: Quarantine;
  id: string;
}): ReturnType<Quarantine['complete']>;
declare function discardCandidate(options: {
  quarantine: Quarantine;
  id: string;
}): ReturnType<Quarantine['discard']>;
declare function reapplyAll(
  options: Omit<ReapplyOptions, 'id'> & { ids?: string[] },
): Promise<{
  done: Array<{ id: string } & Prepared>;
  skipped: Array<{ id: string; code: string }>;
}>;

export {
  Context,
  Description,
  Describe,
  ValidateInner,
  Original,
  Confirm,
  Actor,
  Inspection,
  Failure,
  Prepared,
  ReapplyOptions,
  VERSION,
  TYPE,
  DESTRUCTIVE,
  FORBIDDEN,
  recoveryOpIdOf,
  recoverySaltOf,
  validateRecovery,
  unwrapRecovery,
  authorize,
  inspectCandidate,
  prepareReapply,
  completeReapply,
  discardCandidate,
  reapplyAll,
};
