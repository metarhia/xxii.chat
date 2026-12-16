interface ReservationOther {
  session: string;
  replica: string;
  started: number;
  expires: number;
  reserve: boolean;
}

interface ReservationStorage {
  edit(
    id: string,
    options: { reserve: boolean; entity: string; scope: string },
  ): Promise<{
    others: (ReservationOther & { origin: string })[];
    renew(): Promise<number>;
    release(): Promise<boolean>;
  }>;
  on(name: string, listener: (event: any) => void): unknown;
  off(name: string, listener: (event: any) => void): unknown;
}

interface ReservationServiceOptions {
  storage: ReservationStorage;
  proxy: {
    register(unit: string, methods: object): unknown;
    broadcast(name: string, data: object): void;
  };
  account(): Promise<{ deviceId?: string } | null>;
  report(error: unknown): void;
}

export function createReservationService(options: ReservationServiceOptions): {
  close(): Promise<void>;
};
