interface ReservationOther {
  session: string;
  replica: string;
  started: number;
  expires: number;
  reserve: boolean;
}

interface ReservationUnit {
  hold(target: {
    entity: string;
    scope: string;
    id: string;
  }): Promise<{ token: string; others: ReservationOther[] }>;
  renew(input: { token: string }): Promise<number>;
  release(input: { token: string }): Promise<boolean>;
  on(name: 'changed', listener: (event: any) => void): unknown;
  off(name: 'changed', listener: (event: any) => void): unknown;
}

interface Reservations {
  hold(
    target: { entity: string; scope: string; id: string },
    show: (lines: string[]) => void,
    report?: (error: unknown) => void,
  ): Promise<{ release(): Promise<void> }>;
  close(): void;
}

export function createReservations(options: {
  unit: ReservationUnit;
  names(): Promise<(deviceId: string) => string>;
  interval?: number;
}): Reservations;
export function bindReservations(
  metacom: { api: { reservations: ReservationUnit; devices: any } },
  identity: {
    membership(): Promise<{
      devices: { deviceId: string; name: string }[];
    } | null>;
  },
): Reservations;
export function reservationLines(
  others: ReservationOther[],
  nameOf: (deviceId: string) => string,
): string[];
export function deviceNames(
  devices: { deviceId: string; name: string }[],
  labels?: Record<string, string>,
): (deviceId: string) => string;
export function clock(timestamp: number): string;
