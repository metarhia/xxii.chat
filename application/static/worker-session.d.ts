import type { KeyStore } from 'globalstorage/lib/keys.js';
import type { Storage } from 'globalstorage';

interface SessionRuntime {
  storage: Storage;
  keys: KeyStore;
  activate(): Promise<void>;
}

interface SessionScope {
  clients: Pick<Clients, 'get' | 'matchAll'>;
  registration?: Pick<ServiceWorkerRegistration, 'getNotifications'>;
}

interface WorkerSessionOptions {
  scope: SessionScope;
  current: () => Promise<SessionRuntime | null>;
  readPolicy: (storage: Storage) => Promise<string | null>;
  report: (error: Error) => void;
  channel?: Pick<BroadcastChannel, 'postMessage' | 'addEventListener'>;
  now?: () => number;
  skew?: () => number;
}

interface WorkerSession {
  validate(): boolean;
  handle(event: ExtendableMessageEvent): Promise<void>;
  opened(runtime: SessionRuntime): Promise<void>;
  locked(): void;
  isLocked(): Promise<boolean>;
  refresh(): Promise<void>;
  touch(): Promise<void>;
  guard<T extends Record<K, Served>, K extends keyof T>(
    service: () => T | null,
    name: K,
  ): Served;
}

type Served = (...args: never[]) => Promise<Response | null>;

export function createWorkerSession(
  options: WorkerSessionOptions,
): WorkerSession;

export type { SessionRuntime, SessionScope, WorkerSession };
