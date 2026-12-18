interface LiveCall {
  guest: boolean;
  call: string;
  /** The chat as the tab names it: the pair of a direct chat, else its scope */
  chat: string;
  count: number;
  started: number;
}

interface ActiveCall {
  call: string;
  /** The scope of the chat, as the node names it */
  chat?: unknown;
  count?: unknown;
  started?: unknown;
  ended?: unknown;
}

interface LiveChanges {
  fresh: ActiveCall[];
  gone: string[];
}

declare class LiveCalls {
  get(call: string): LiveCall | null;
  has(call: string): boolean;
  inChat(chat: string): LiveCall | null;
  update(data: ActiveCall, guest?: boolean): LiveCall;
  end(call: string): void;
  clear(): void;
  reload(load: () => Promise<unknown>): Promise<LiveChanges | null>;
}

export { LiveCall, ActiveCall, LiveChanges, LiveCalls };
