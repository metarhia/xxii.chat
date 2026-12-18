import type { FileEntry, ServedBlobs } from './file-service.js';

/**
 * Blobs of a file of an entry, from a linked device. A request names the
 * chat, the entry and the manifest digest, never a bare digest.
 */
interface MeshBlobs {
  have(device: string, entry: FileEntry, ids: string[]): Promise<string[]>;
  get(
    device: string,
    entry: FileEntry,
    id: string,
    signal?: AbortSignal,
  ): Promise<Uint8Array | null>;
}

interface FileMesh {
  peer: MeshBlobs;
  devices(): string[];
}

/** A device of a verified mesh link and its account. */
interface LinkedDevice {
  deviceId: string;
  userId: string;
}

declare function createFileLinks(options: {
  proxy: { register(unit: string, methods: object): void };
  /** The rights of the chat: may this device read the entry `operation`? */
  authorize(peer: {
    device: string;
    userId: string;
    scope: string;
    operation: string;
    blob: string;
  }): Promise<boolean>;
  blobs: ServedBlobs;
  storage: import('globalstorage').Storage;
  transfer: unknown;
  report?: (error: Error) => void;
}): FileMesh & {
  setReachable(devices: LinkedDevice[], client: unknown): void;
  close(): void;
};

export { MeshBlobs, FileMesh, LinkedDevice, createFileLinks };
