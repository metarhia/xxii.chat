import type { DirectApi, ChangeEvent } from './direct-service.js';
import type { DeliveryState } from './direct-delivery.js';

interface ChatProjection {
  get(id: string): Record<string, unknown> | null;
  keys(entity?: string): IterableIterator<string>;
  on(name: string, listener: (event: any) => unknown): void;
  off(name: string, listener: (event: any) => unknown): void;
}

interface DirectView {
  conversation: string;
  peer: string;
  replica: ChatProjection;
  loaded: boolean;
  busy: Promise<void>;
  loading: Promise<boolean> | null;
}

interface DirectChat {
  open(args: {
    conversation: string;
    peer: string;
    expected?: { userId: string; deviceId: string };
  }): DirectView;
  close(view: DirectView): void;
  load(view: DirectView): Promise<boolean>;
  handle(event: ChangeEvent & { conversation: string }): void;
  markRead(conversation: string, ids: string[]): Promise<number>;
  refresh(view: DirectView): Promise<void>;
  deliveryOf(conversation: string, id: string): DeliveryState | undefined;
}

declare function createDirectChat(options: {
  api: Pick<DirectApi, 'query' | 'delivery' | 'read'>;
  report?: (error: Error) => void;
  changed?: (view: DirectView) => void;
}): DirectChat;

export { ChatProjection, DirectView, DirectChat, createDirectChat };
