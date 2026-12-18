import type { FileSwarm, SwarmMessage } from './file-swarm.js';

type WatchRight = { token: string } | { chat: string; operation: string };
type Place = { room: string; peer: string };
type VideoSignal = {
  protocol: 'metacom:rtc';
  version: 1;
  source: string;
  target: string;
  generation: string;
} & (
  | { description: RTCSessionDescriptionInit }
  | { candidate: RTCIceCandidateInit }
);

interface Events<T> {
  on<K extends keyof T>(name: K, listener: (event: T[K]) => void): void;
  off<K extends keyof T>(name: K, listener: (event: T[K]) => void): void;
}

interface VideoApi extends Events<{
  peers: { room: string; peers: string[] };
  signal: { room: string; message: VideoSignal };
}> {
  announce(
    args: Place & WatchRight & { host?: string; source: boolean },
    options?: { signal: AbortSignal; timeout: number },
  ): Promise<{ peers: string[]; iceServers?: RTCIceServer[] } | null>;
  signal(
    args: {
      room: string;
      from: string;
      to: string;
      message: VideoSignal;
    },
    options?: { signal: AbortSignal },
  ): Promise<boolean>;
  leave(args: Place): Promise<boolean>;
}

interface SwarmLink {
  announce(message: SwarmMessage): void;
  drop(id: string): void;
  close(): void;
}

interface SwarmLinkOptions {
  api: VideoApi;
  client?: Events<{ open: void; close: void; status: { connected: boolean } }>;
  room: string;
  peer?: string;
  right: WatchRight;
  host?: string;
  swarm: Pick<FileSwarm, 'state' | 'add' | 'drop' | 'receive' | 'serve'>;
  count: number;
  sizes(index: number): number;
  relayOnly?: boolean;
  RTCPeerConnection?: typeof RTCPeerConnection;
  timers?: Pick<Window, 'setTimeout' | 'clearTimeout'>;
  now?(): number;
}

declare function createSwarmLink(options: SwarmLinkOptions): SwarmLink;

export { VideoApi, WatchRight, SwarmLinkOptions, SwarmLink, createSwarmLink };
