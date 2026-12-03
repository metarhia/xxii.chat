type HostedEntity = 'chat' | 'feed';
type HostedPreference = 'selected' | 'pending' | 'unavailable';

interface HostedResource {
  id: string;
  scope: string;
  entity: HostedEntity;
}

interface HostedCreateFields {
  name: string;
  icon?: string;
  description?: string;
  created?: number;
}

interface HostedCreated {
  scope: string;
  record: {
    id: string;
    entity: HostedEntity;
    value: Record<string, unknown>;
  };
  wire: Record<string, unknown>;
}

interface HostedState {
  key: string;
  connection: 'ready' | 'offline' | 'auth';
  resources: Array<HostedResource & { state: HostedPreference }>;
}

interface HostedPage extends HostedState {
  entries: Array<
    HostedResource & {
      name: string;
      description: string;
      icon: string;
      state: 'selected' | 'available';
    }
  >;
  cursor: string | null;
}

interface HostedApi {
  state(): Promise<HostedState>;
  catalogue(args: {
    expected: string;
    entity: HostedEntity;
    after?: string | null;
    limit?: number;
  }): Promise<HostedPage>;
  select(args: {
    expected: string;
    scope: string;
    selected: boolean;
  }): Promise<HostedState>;
}

interface HostedOwner {
  userId: string;
  deviceId: string;
}

interface HostedConnection extends HostedOwner {
  sessionId: string;
  node?: string;
  client: {
    load(unit: string): Promise<unknown>;
    api: {
      hosting?: {
        create?(args: {
          scope: string;
          fields: HostedCreateFields;
        }): Promise<HostedCreated>;
        catalogue(
          args: Omit<Parameters<HostedApi['catalogue']>[0], 'expected'>,
        ): Promise<{ resources: HostedPage['entries']; cursor: string | null }>;
        select(
          args: Omit<Parameters<HostedApi['select']>[0], 'expected'>,
        ): Promise<{ scope: string; selected: boolean; writable: boolean }>;
      };
    };
  };
}

interface HostingOptions {
  replica: {
    read(id: string): Promise<{
      entity: string;
      scope: string;
      data: Record<string, unknown> | null;
    } | null>;
    mutate(
      commands: Array<{
        op: 'assign';
        entity: string;
        id: string;
        fields: Record<string, unknown>;
        scope: string;
        sync: false;
      }>,
    ): Promise<unknown>;
  };
  proxy: {
    register(unit: string, methods: Record<string, Function>): void;
    broadcast(event: string, data: object): void;
  };
  account(): Promise<HostedOwner | null>;
  connection(): HostedConnection | null;
  node?(): string | null;
  allowOffline?(owner: HostedOwner): boolean | Promise<boolean>;
  beforeDeselect?(scope: string): Promise<boolean>;
  onChange?(): unknown;
  report?(error: unknown): void;
}

declare function scopeOf(entity: HostedEntity, id: string): string;
declare const HOSTED_ENTITIES: readonly string[];
declare function createHosting(options: HostingOptions): {
  api: HostedApi;
  restore(): Promise<HostedState>;
  invalidate(): void;
  lease(): {
    version: string;
    signal: AbortSignal;
    scopes: Set<string>;
    writable: Set<string>;
  };
  mayWrite(scope: string): Promise<boolean>;
  mayRead(scope: string): Promise<boolean>;
  create(scope: string, fields: HostedCreateFields): Promise<HostedCreated>;
};

export {
  HostedApi,
  HostedConnection,
  HostedEntity,
  HostedPage,
  HostedResource,
  HostedState,
  HostingOptions,
  createHosting,
  scopeOf,
  HOSTED_ENTITIES,
};
