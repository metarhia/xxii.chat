interface RosterState {
  call?: unknown;
  participants?: unknown;
}

interface CallSummary {
  ended: number;
  peak: number;
  names: string[];
}

declare class CallBook {
  id: string;
  chat: string;
  isHost: boolean;
  joined: boolean;
  ended: boolean;
  closed: boolean;
  phase: string;
  peak: number;
  constructor(
    id: string,
    chat: string,
    isHost: boolean,
    nick: string,
    peer: string,
  );
  raise(call: string, count: number): void;
  noteRoster(state: RosterState | null): void;
  follow(phase: string): void;
  end(call: string): boolean;
  miss(call: string): boolean;
  close(hasJoined: boolean): CallSummary | null;
}

export { RosterState, CallSummary, CallBook };
