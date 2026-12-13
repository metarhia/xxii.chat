import type { ProtectionBoard } from './protection-board.js';

interface MirrorLink {
  state(): Promise<{ notes?: unknown }>;
  retryLink(args: { device: string }): Promise<unknown>;
  on(name: 'state', listener: (view: { notes?: unknown }) => void): void;
  off(name: 'state', listener: (view: { notes?: unknown }) => void): void;
}

interface MirrorOptions {
  board: ProtectionBoard;
  link: () => MirrorLink | null | undefined;
  interval?: number;
}

interface Mirror {
  start(): void;
  stop(): void;
}

declare function createMirror(options: MirrorOptions): Mirror;

export { MirrorLink, MirrorOptions, Mirror, createMirror };
