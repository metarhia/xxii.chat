import type { FileListItem } from './file-service.js';

interface RemoteRecording {
  id: string;
  title: string;
  chatName: string;
  state: string;
  started: number;
  stopped: number;
  duration?: number;
  size: number;
  mime: string;
  extension: string;
  folder: string;
  remote: {
    fileId: string;
    status: string;
    present: number;
    chunks: number;
    kind: string;
  };
  posterUrl: string;
}

declare function addProtectedFile(
  metacom: { api: Record<string, any> },
  blob: Blob,
  meta?: {
    name?: string;
    mime?: string;
    kind?: string;
    duration?: number;
    conversation?: string;
    expected?: { userId: string; deviceId: string };
    chunkSize?: number;
    files?: { add(args: unknown): Promise<unknown> };
    task?: { update(patch: unknown): void; finish(): void } | null;
    signal?: AbortSignal | null;
  },
): Promise<{ fileId: string; rev: number; length: number; manifestId: string }>;
declare function remoteRecordingOf(item: FileListItem): RemoteRecording;
declare function remoteLabelOf(remote: {
  status: string;
  present: number;
  chunks: number;
}): string;

interface RecordingsApi {
  recordings(): Promise<{ items: FileListItem[] }>;
  url(args: { fileId: string }): Promise<{ url: string; mime: string }>;
}

declare function createRemote(loadApi: () => RecordingsApi | undefined): {
  list(): Promise<FileListItem[]>;
  url(fileId: string): Promise<{ url: string; mime: string }>;
};

export {
  RemoteRecording,
  addProtectedFile,
  remoteRecordingOf,
  remoteLabelOf,
  createRemote,
};
