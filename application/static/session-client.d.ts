import type { LockSettings, PasswordDerivation } from './session-rules.js';

type ClientState = 'unknown' | 'unprotected' | 'locked' | 'unlocked';

interface SessionStatus {
  state: 'unprotected' | 'locked' | 'unlocked';
  derivation: PasswordDerivation | null;
  session: { id: string; unlockedAt: number; lastActivity: number } | null;
  readonly policy: Readonly<LockSettings>;
  retryAt: number;
}

interface SessionClientOptions {
  win?: Window;
  worker: () => ServiceWorker | null;
  channel?: Pick<BroadcastChannel, 'postMessage' | 'addEventListener'>;
}

declare class SessionClient extends EventTarget {
  constructor(options: SessionClientOptions);
  readonly state: ClientState;
  readonly policy: Readonly<LockSettings>;
  readonly isProtected: boolean;
  status(): Promise<SessionStatus>;
  open(): Promise<boolean>;
  join(): Promise<boolean>;
  unlock(password: string): Promise<boolean>;
  enable(password: string): Promise<void>;
  verify(password: string): Promise<boolean>;
  change(current: string, password: string): Promise<void>;
  disable(current: string): Promise<void>;
  lock(reason?: string): void;
  keepAlive(isBusy: () => boolean): void;
  activity(): void;
  check(): boolean;
  setPolicy(policy: LockSettings): void;
}

export function createSessionClient(
  options: SessionClientOptions,
): SessionClient;

export function isLocking(doc?: Document): boolean;

/** The text of a refused session call. */
export function sessionText(error: Error & { code?: string }): string;

export { SessionClient };
export type { ClientState, SessionStatus };
