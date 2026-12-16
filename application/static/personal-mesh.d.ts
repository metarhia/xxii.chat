import type { MeshMessage } from './pairing-service.js';

interface PairingLink {
  peers(args: {
    devices: Array<{ deviceId: string; userId: string; name: string }>;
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

declare function bindWorker(options: {
  mesh: any;
  link: PairingLink;
  peersync: any;
  peerfiles?: any;
  interval?: number;
}): () => void;

export { bindWorker };
