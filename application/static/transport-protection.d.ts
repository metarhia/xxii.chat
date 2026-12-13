type TransportKind = 'node' | 'ordinary' | 'swarm' | 'mesh' | 'application';

type TransportLevel =
  | 'idle'
  | 'local'
  | 'protected'
  | 'basic'
  | 'development'
  | 'warning'
  | 'blocked';

interface DevelopmentConfig {
  readonly origins: readonly string[];
}

interface TransportOptions {
  kind?: TransportKind;
  connected?: boolean;
  development?: DevelopmentConfig;
  canRetry?: boolean;
  pinned?: string;
}

interface TransportDescription {
  readonly kind: TransportKind | '';
  readonly level: TransportLevel;
  readonly label: string;
  readonly detail: string;
  readonly warning: string;
  readonly blocking: boolean;
  readonly retry: boolean;
  readonly review: boolean;
  readonly code: string;
}

declare const DEVELOPMENT: DevelopmentConfig;
declare const LEVELS: readonly TransportLevel[];
declare function describeTransport(
  protection: unknown,
  options?: TransportOptions,
): TransportDescription;
declare function describeApplication(
  isEncrypted: boolean,
): TransportDescription | null;
declare function describeRelayedMedia(name: string): string;
declare function describeConnecting(kind?: TransportKind): TransportDescription;
declare function describeRetry(until: number, now?: number): string;
declare function worstOf(
  descriptions: Iterable<TransportDescription>,
): TransportDescription | null;

export {
  TransportKind,
  TransportLevel,
  DevelopmentConfig,
  TransportOptions,
  TransportDescription,
  DEVELOPMENT,
  LEVELS,
  describeTransport,
  describeApplication,
  describeRelayedMedia,
  describeConnecting,
  describeRetry,
  worstOf,
};
