import type { FileService } from './file-service.js';

declare const PREFIX: string;

declare function isProtectedFileUrl(url: URL, origin?: string): boolean;
declare function routeOf(pathname: string): { fileId: string } | null;
declare function serveProtectedFile(
  request: Request,
  url: URL,
  service:
    | (Pick<FileService, 'describe' | 'range'> &
        Partial<Pick<FileService, 'serveLocal'>>)
    | null,
  options?: { waitUntil?: (lifetime: Promise<void>) => void },
): Promise<Response>;
declare function fileUrlOf(
  fileId: string,
  name?: string,
  conversation?: string,
): string;

export { PREFIX, isProtectedFileUrl, routeOf, serveProtectedFile, fileUrlOf };
