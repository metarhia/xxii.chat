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

export { FileLink, ChatFile };
export { MAX_LINKS, checkLinkHash, linkMessage };
export { linkUrlOf, chatUrlOf };
export { parseLink, parseChatUrl };
