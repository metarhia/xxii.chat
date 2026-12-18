import type { Metacom } from 'metacom';
import type { Home } from './node-home.js';
import type { IdentityService } from './identity.js';
import type { BlobConnection } from './node-blobs.js';

interface ContactRoute {
  conversation: string;
  userId: string;
  deviceId: string;
  peer: string;
  request: string;
  home: Home;
  here: string;
  pending: boolean;
}

interface ContactNodeState {
  connected: boolean;
  code: string;
  retry: number;
}

interface ContactNodes {
  call<T = unknown>(
    conversation: string,
    method: string,
    args: object,
  ): Promise<T>;
  upload<T>(
    conversation: string,
    task: (connection: () => BlobConnection | null) => Promise<T>,
  ): Promise<T>;
  hold(
    conversation: string,
    listener?: (event: string, data?: unknown) => void,
  ): () => void;
  state(conversation: string): ContactNodeState;
  close(conversation?: string): void;
  introduce(
    conversation: string,
    args: { text: string; token?: string },
  ): Promise<true>;
  evidence(conversation: string): Promise<true>;
}

interface NodeOptions {
  identity: Pick<IdentityService, 'api' | 'use' | 'useAccount' | 'snapshot'>;
  route(conversation: string, intro?: boolean): ContactRoute | null;
  connect: typeof Metacom.create;
  positions?: Map<string, number>;
  idle?: number;
  backoff?: number;
  onKey?(conversation: string, matches: boolean): void;
  report?(error: Error): void;
}

declare function createContactNodes(options: NodeOptions): ContactNodes;
declare function evidencePage(texts: string[], after: number): string[];

export {
  ContactRoute,
  ContactNodeState,
  ContactNodes,
  NodeOptions,
  createContactNodes,
  evidencePage,
};
