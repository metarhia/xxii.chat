interface RelayEvent {
  id: string;
  method?: string;
  seq?: number;
  text?: string;
  reason?: string;
}

interface RelayCalls {
  create(args: {
    id: string;
    method: string;
    ttl?: number;
    withCode?: boolean;
  }): Promise<{ id: string; method: string; code: string | null; ttl: number }>;
  join(args: {
    id?: string;
    code?: string;
  }): Promise<{ id: string; method: string; ttl: number }>;
  exchange(args: { id: string; seq: number; text: string }): Promise<unknown>;
  confirm(args: { id: string }): Promise<unknown>;
  cancel(args: { id: string }): Promise<unknown>;
}

interface PairingRelay extends RelayCalls {
  on(name: string, handler: (data: RelayEvent) => void): void;
}

interface RelayConnection {
  active: boolean;
  load(...units: string[]): Promise<void>;
  api: {
    pairing: RelayCalls & {
      on(name: string, handler: (data: RelayEvent) => void): void;
    };
  };
}

declare function createServerRelay(
  connection: () => RelayConnection | null,
  open?: () => Promise<unknown>,
): PairingRelay;

export {
  RelayEvent,
  RelayCalls,
  PairingRelay,
  RelayConnection,
  createServerRelay,
};
