import type { OutgoingFile } from './chat-lists.js';

/** Hands a file to the worker before `chat/send`. */
declare function holdFile(
  metacom: { api: Record<string, any> },
  blob: Blob,
  meta: {
    chat: string;
    name?: string;
    mime?: string;
    task?: { update(patch: unknown): void; finish(): void } | null;
    signal?: AbortSignal | null;
  },
): Promise<Pick<OutgoingFile, 'local' | 'name' | 'mime' | 'size'>>;

export { holdFile };
