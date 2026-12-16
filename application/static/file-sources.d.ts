interface FileSource {
  id: string;
  kind: string;
  cost: number;
  authorized: boolean;
  has(id: string): boolean | undefined;
  get(id: string, signal?: AbortSignal): Promise<Uint8Array | null>;
  refresh(ids: string[], isForced?: boolean): Promise<void>;
  forget?(id: string): boolean;
}

interface BlobRemote {
  have(scope: string, ids: string[]): Promise<string[]>;
  get(
    scope: string,
    id: string,
    signal?: AbortSignal,
  ): Promise<Uint8Array | null>;
  put(
    scope: string,
    id: string,
    bytes: Uint8Array,
    signal?: AbortSignal,
  ): Promise<unknown>;
  list?(
    scope: string,
    after?: string,
  ): Promise<{
    ids: string[];
    next: string | null;
  }>;
  remove?(scope: string, ids: string[]): Promise<unknown>;
}

interface BlobPeer {
  have(device: string, scope: string, ids: string[]): Promise<string[]>;
  get(
    device: string,
    scope: string,
    id: string,
    signal?: AbortSignal,
  ): Promise<Uint8Array | null>;
}

declare const MESH_COST: number;
declare const SERVER_COST: number;
declare const INVENTORY_BATCH: number;

declare function remoteSource(options: {
  id: string;
  kind: string;
  cost: number;
  have(ids: string[]): Promise<string[]>;
  get(id: string, signal?: AbortSignal): Promise<Uint8Array | null>;
  authorized?: boolean;
}): FileSource;
declare function serverSource(options: {
  remote: BlobRemote;
  scope: string;
}): FileSource;
declare function meshSource(options: {
  peer: BlobPeer;
  device: string;
  scope: string;
  authorized?: boolean;
}): FileSource;

export {
  FileSource,
  BlobRemote,
  BlobPeer,
  MESH_COST,
  SERVER_COST,
  INVENTORY_BATCH,
  remoteSource,
  serverSource,
  meshSource,
};
