declare const TOKEN_BYTES: number;
declare const MAX_LINKS: number;
declare function checkLinkHash(hash: unknown): void;
declare function linkMessage(error: unknown): string;

/** A video by link: the page sends only the token to the node. */
interface FileLink {
  blob: string;
  token: string;
  /** `b64u(fileKey)`, or `''` for an open file. */
  key: string;
  details: string;
}

/** A file of an open chat, watched by its entry without a token. */
interface ChatFile {
  chat: string;
  operation: string;
  blob: string;
  details: string;
}

declare function newToken(): string;
/** `b64u(sha256(token))`, the only form of the token the node keeps. */
declare function tokenHashOf(token: string): Promise<string>;
/** `/watch.html#<blob>.<token>.<key>.<details>`. */
declare function linkUrlOf(
  link: Omit<FileLink, 'details'> & {
    details?: string;
  },
): string;
/** `/watch.html?chat=&message=&blob=&details=`. */
declare function chatUrlOf(
  file: Omit<ChatFile, 'details'> & {
    details?: string;
  },
): string;
declare function parseLink(hash: string): FileLink | null;
declare function parseChatUrl(search: string): ChatFile | null;

/** Links of own personal files on the node (`files` unit, P1). */
declare function createLinkClient(options: {
  files: {
    link(args: {
      digest: string;
      operation: string;
      hash: string;
    }): Promise<{ hash: string; created: number }>;
    links(args: { after: string; limit: number }): Promise<{
      links: object[];
      next: string | null;
    }>;
    unlink(args: { hash: string }): Promise<boolean>;
  };
}): {
  create(file: {
    blob: string;
    operation: string;
    key: string;
    details?: string;
  }): Promise<{ url: string; hash: string; created: number }>;
  list(page?: { after?: string; limit?: number }): Promise<{
    links: object[];
    next: string | null;
  }>;
  withdraw(hash: string): Promise<boolean>;
};

export { FileLink, ChatFile, TOKEN_BYTES };
export { MAX_LINKS, checkLinkHash, linkMessage };
export { newToken, tokenHashOf, linkUrlOf, chatUrlOf };
export { parseLink, parseChatUrl, createLinkClient };
