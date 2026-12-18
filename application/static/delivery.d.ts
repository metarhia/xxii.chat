interface SendingProgress {
  state: 'sealing' | 'uploading' | 'stopped';
  size: number;
  done: number;
}

interface FetchingProgress {
  state: string;
  count?: number;
  stored?: number;
}

interface DeliveryRecord {
  status?: string;
  delivered?: boolean;
  code?: string;
  waits?: string;
}

declare function deliveryOf(
  record: DeliveryRecord,
  progress?: SendingProgress | null,
): string;

declare class Transfers {
  restore(state: {
    sending?: Array<SendingProgress & { opId: string }>;
    active?: Array<FetchingProgress & { blob: string }>;
  }): void;
  sent(progress: SendingProgress & { opId: string }): void;
  fetched(progress: FetchingProgress & { blob: string }): string;
  forget(opId: string): void;
  sending(opId: string): SendingProgress | null;
  fetching(blob: string): string;
}

export { SendingProgress, FetchingProgress, DeliveryRecord };
export { deliveryOf, Transfers };
