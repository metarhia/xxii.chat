import type { Storage } from 'globalstorage';
import type { MetacomProxy, RouterClient } from 'metacom';
import type { createPeerTransfer } from './peer-transfer.js';

interface VideoIdentity {
  userId: string;
  deviceId: string;
}

interface VideoAccount {
  (): VideoIdentity | null | Promise<VideoIdentity | null>;
  signal?(): AbortSignal;
}

interface VideoStoreOptions {
  storage: Storage;
  proxy: Pick<MetacomProxy, 'register'>;
  account: VideoAccount;
  transfer: ReturnType<typeof createPeerTransfer>;
  report?: (error: unknown) => void;
}

export function createVideoStore(options: VideoStoreOptions): {
  serve(
    request: Request,
    input: { id: string; room: string },
    context: {
      client: RouterClient;
      waitUntil?: (task: Promise<unknown>) => void;
    },
  ): Promise<Response | null>;
};
