import type { MeshMessage } from './pairing-service.js';

interface PairingLink {
  peers(args: {
    devices: Array<{
      deviceId: string;
      userId: string;
      name: string;
    }>;
    notes: unknown[];
  }): Promise<unknown>;
  inbound(args: {
    from: string;
    kind: string;
    id: string;
    text: string;
  }): Promise<unknown>;
  on(name: 'outbound', handler: (message: MeshMessage) => void): void;
  on(name: 'retry', handler: (message: { device: string }) => void): void;
  off(name: 'outbound', handler: (message: MeshMessage) => void): void;
  off(name: 'retry', handler: (message: { device: string }) => void): void;
}

interface PeerChatLink {
  devices(args: {
    devices: Array<{ deviceId: string; userId: string }>;
  }): Promise<number>;
  frame(args: { from: string; text: string }): Promise<boolean>;
  on(
    name: 'outbound',
    handler: (message: { device: string; text: string }) => void,
  ): void;
  on(name: 'reach', handler: (message: { scope: string }) => void): void;
  off(name: 'outbound' | 'reach', handler: (message: never) => void): void;
}

interface WorkerEvents<T> {
  on<K extends keyof T>(name: K, listener: (event: T[K]) => void): void;
  off<K extends keyof T>(name: K, listener: (event: T[K]) => void): void;
}

interface WorkerRequest {
  device: string;
  request: string;
}

interface InventoryRequest extends WorkerRequest {
  scope: string;
  operation: string;
  blob: string;
  ids: string[];
}

interface TransferRequest extends WorkerRequest {
  method: 'open' | 'manifest' | 'readRanges' | 'release';
  args: object;
}

interface DirectLink {
  state?(): Promise<unknown>;
  on(name: 'state', handler: (view: unknown) => void): void;
  off(name: 'state', handler: (view: unknown) => void): void;
}

declare function bindWorker(options: {
  mesh: any;
  link: PairingLink;
  peerchat: PeerChatLink | null;
  peerfiles?: WorkerEvents<{ request: InventoryRequest }> & {
    replyHave(reply: InventoryRequest): Promise<boolean>;
  };
  peertransfer?: WorkerEvents<{
    request: TransferRequest;
    cancel: WorkerRequest;
  }>;
  direct?: DirectLink;
  interval?: number;
}): () => void;

export { bindWorker };
