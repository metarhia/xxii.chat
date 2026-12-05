interface NodeDescriptor {
  fingerprint: string;
  replica: string;
  parent: string | null;
}

interface UpstreamState {
  state:
    | 'idle'
    | 'pending'
    | 'authenticated'
    | 'unsupported'
    | 'failed'
    | 'closed';
  code: string;
  node?: NodeDescriptor;
  sessionId?: string;
  head?: string;
  userId?: string;
  deviceId?: string;
}

interface UpstreamMetacom {
  load(...units: string[]): Promise<void>;
  api: {
    auth?: {
      challenge(args: object): Promise<{ challenge: string }>;
      authenticate(args: { response: string }): Promise<{
        sessionId: string;
        head: string;
        userId: string;
        deviceId: string;
      }>;
      on(name: string, listener: (data: { reason?: string }) => void): void;
    };
  };
}

interface UpstreamAuth {
  restore(metacom: UpstreamMetacom): Promise<UpstreamState>;
  disconnect(code?: string): void;
  settled(): Promise<UpstreamState>;
  state(): UpstreamState;
}

declare const DEADLINE_MS: number;

declare function createUpstreamAuth(options: {
  identity: {
    respond(
      challenge: string,
      expect: { role: 'server'; audience: string },
      withProof?: boolean,
    ): Promise<{ text: string }>;
  };
  origin: string;
  report?: (error: Error) => void;
  deadline?: number;
  verifyNode?(
    client: UpstreamMetacom,
    endpoint: string,
    principal: { userId: string; deviceId: string; sessionId: string },
    signal: AbortSignal,
  ): Promise<NodeDescriptor>;
}): UpstreamAuth;

export {
  UpstreamState,
  UpstreamMetacom,
  UpstreamAuth,
  DEADLINE_MS,
  createUpstreamAuth,
};
