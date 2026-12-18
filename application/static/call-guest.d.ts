import type { app } from './domain.js';
import type { SignalRouter } from './call.js';
import type { GuestCall, GuestMethod } from './mesh-routes.js';

interface GuestEvent {
  name: 'state' | 'signal' | 'ringing' | 'ended';
  data: { call: string; [key: string]: unknown };
}

declare function guestApi(
  direct: { dial(args: GuestCall): Promise<unknown> },
  conversation: string,
): {
  call: Record<GuestMethod, (args: object) => Promise<unknown>>;
  router: SignalRouter;
  state?: GuestEvent['data'];
  ended?: GuestEvent['data'];
};

declare function guestEvent(client: typeof app, event: GuestEvent): void;
declare function crossed(
  client: typeof app,
  chat: string,
  incoming: string,
): Promise<void>;

export { GuestEvent, guestApi, guestEvent, crossed };
