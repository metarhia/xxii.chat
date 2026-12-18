import type { ContactNodes, NodeOptions } from './contact-nodes.js';

type GuestMethod =
  'start' | 'join' | 'signal' | 'update' | 'ping' | 'leave' | 'end';

interface GuestCall {
  conversation: string;
  method: GuestMethod;
  args: object;
}

interface GuestSignal {
  scope: string;
  to: string;
  data: object;
}

interface GuestContext {
  client: {
    on(event: 'close', listener: () => void): void;
    off(event: 'close', listener: () => void): void;
    emit(event: 'direct/signal' | 'direct/call', data: object): void;
  };
}

type Service = Pick<ContactNodes, 'call'>;

declare function createGuestRoutes(): {
  createNodes(options: NodeOptions): ContactNodes;
  linked(
    client: GuestContext['client'],
    devices: { deviceId: string; userId: string }[],
  ): void;
  api(service: Service): {
    remote(args: { conversation: string }): boolean;
    signal(args: GuestSignal, context: GuestContext): Promise<boolean>;
    dial(args: GuestCall, context: GuestContext): Promise<unknown>;
  };
};

export { GuestMethod, GuestCall, GuestSignal, createGuestRoutes };
