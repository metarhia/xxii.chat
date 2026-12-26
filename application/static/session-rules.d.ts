interface LockSettings {
  idle: number;
  sleep: boolean;
}

interface PasswordDerivation {
  name: 'PBKDF2';
  hash: 'SHA-256';
  iterations: number;
  salt: string;
}

interface SessionTimes {
  lastActivity: number;
  skew0: number;
}

type SessionProblem = '' | 'none' | 'idle' | 'sleep';

type SessionCode =
  | 'session/wrong'
  | 'session/wait'
  | 'session/other'
  | 'session/expired'
  | 'session/none'
  | 'session/unprotected'
  | 'session/unsupported'
  | 'session/client'
  | 'session/worker'
  | 'session/timeout'
  | 'session/incompatible'
  | 'session/error'
  | 'ELOCKED';

interface SessionError extends Error {
  code: SessionCode;
  retryAt?: number;
  silent?: boolean;
}

export const SESSION_TYPE: 'xxii:session';
export const SESSION_CHANNEL: 'xxii:session';
export const LOCK_KEY: 'xxii:lock';
export const LOCK_DEFAULTS: Readonly<LockSettings>;
export const IDLE_CHOICES: number[];
export const SKEW_MS: number;
export const ACTIVITY_MS: number;
export const PARTICIPANTS_MS: number;
export const MIN_PASSWORD: number;
export const ITERATIONS: number;
export const MAX_DELAY_MS: number;

export function lockSettingsOf(value: unknown): LockSettings;
export function lockText(value: unknown): string;
export function skewOf(clock?: {
  Date: DateConstructor;
  performance: Performance;
}): number;
export function sessionProblem(
  session: SessionTimes | null,
  policy: LockSettings,
  clock: { now: number; skew: number },
): SessionProblem;
export function deadlineOf(
  session: Pick<SessionTimes, 'lastActivity'>,
  policy: LockSettings,
): number;
export function retryDelay(failures: number): number;
export function isPassword(password: unknown): boolean;
export function newDerivation(crypto?: Crypto): PasswordDerivation;
export function isDerivation(value: unknown): value is PasswordDerivation;
export function isCurrentDerivation(value: unknown): boolean;
export function deriveUnlockKey(
  password: string,
  derivation: PasswordDerivation,
): Promise<CryptoKey>;
export function sessionError(
  code: string,
  message: string,
  fields?: object,
): SessionError;
export function lockedError(): SessionError;
export function lockedResponse(): Response;

export type {
  LockSettings,
  PasswordDerivation,
  SessionTimes,
  SessionProblem,
  SessionCode,
  SessionError,
};
