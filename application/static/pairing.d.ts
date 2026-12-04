type PairingStatus =
  | 'created'
  | 'joined'
  | 'authenticated'
  | 'confirmed'
  | 'admitted'
  | 'synchronizing'
  | 'ready'
  | 'cancelled'
  | 'expired'
  | 'failed';

type PairingMode = 'secret' | 'sas' | 'resume';

declare const VERSION: number;
declare const MESSAGE_MAX: number;
declare const INNER_MAX: number;
declare const EXCHANGE_MAX: number;
declare const MESSAGES_MAX: number;
declare const REVISIONS_MAX: number;
declare const PROOF_MAX_BYTES: number;
declare const PROOF_MAX_EVENTS: number;
declare const PART_MAX_BYTES: number;
declare const SECRET_MODE: 'secret';
declare const SAS_MODE: 'sas';
declare const RESUME_MODE: 'resume';
declare const POLICIES: string[];
declare const REASONS: string[];
declare const STATUSES: PairingStatus[];
declare const TERMINAL: PairingStatus[];

declare function isTerminal(status: string): boolean;
declare function readWire(
  text: string,
  id: string,
): Record<string, unknown> & { t: string };
declare function readInner(
  record: unknown,
): Record<string, unknown> & { t: string };

export {
  PairingStatus,
  PairingMode,
  VERSION,
  MESSAGE_MAX,
  INNER_MAX,
  EXCHANGE_MAX,
  MESSAGES_MAX,
  REVISIONS_MAX,
  PROOF_MAX_BYTES,
  PROOF_MAX_EVENTS,
  PART_MAX_BYTES,
  SECRET_MODE,
  SAS_MODE,
  RESUME_MODE,
  POLICIES,
  REASONS,
  STATUSES,
  TERMINAL,
  isTerminal,
  readWire,
  readInner,
};
