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

type PairingMode = 'secret' | 'sas';

declare const VERSION: number;
declare const MESSAGE_MAX: number;
declare const INNER_MAX: number;
declare const EXCHANGE_MAX: number;
declare const MESSAGES_MAX: number;
declare const REVISIONS_MAX: number;
declare const SECRET_MODE: 'secret';
declare const SAS_MODE: 'sas';
declare const POLICIES: string[];
declare const STATUSES: PairingStatus[];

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
  SECRET_MODE,
  SAS_MODE,
  POLICIES,
  STATUSES,
  isTerminal,
  readWire,
  readInner,
};
