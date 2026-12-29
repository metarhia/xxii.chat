import type { FileRoute, FileService } from './file-service.js';

declare function isProtectedFileUrl(url: URL, origin?: string): boolean;
/** Reads the file name, scope, entry operation, type and size from the URL. */
declare function routeOf(url: URL): FileRoute | null;
declare function serveProtectedFile(
  request: Request,
  url: URL,
  service:
    | (Pick<FileService, 'describe' | 'range'> &
        Partial<Pick<FileService, 'serveLocal' | 'isGone'>>)
    | null,
  options?: { waitUntil?: (lifetime: Promise<void>) => void },
): Promise<Response>;
/**
 * `mime` of the entry: open chats take the content type from it.
 * `operation` is the opId of the entry, which the node needs for a read.
 */
declare function fileUrlOf(
  blob: string,
  name: string,
  chat: string,
  mime: string,
  size?: number,
  operation?: string,
): string;

export { isProtectedFileUrl, routeOf, serveProtectedFile, fileUrlOf };
