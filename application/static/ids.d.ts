type IdKind =
  | 'device'
  | 'user'
  | 'event'
  | 'conversation'
  | 'session'
  | 'operation'
  | 'admission'
  | 'transfer'
  | 'invite';

declare function isHex64(value: unknown): boolean;
declare function isConversationId(value: unknown): boolean;
declare function isRandomId(value: unknown): boolean;
declare function isId(kind: string, value: unknown): boolean;
declare function checkId(kind: IdKind, value: unknown): string;
declare function isDeviceId(value: unknown): boolean;
declare function isUserId(value: unknown): boolean;
declare function isEventId(value: unknown): boolean;
declare function randomId(): string;
declare function deviceIdOf(signPublic: Uint8Array): Promise<string>;
declare function userIdOf(genesisBody: unknown): Promise<string>;
declare function eventIdOf(eventBody: unknown): Promise<string>;
declare function conversationIdOf(userA: string, userB: string): string;
declare function peersOf(conversationId: string): { low: string; high: string };
declare function fingerprintRows(id: string): string[];

export {
  IdKind,
  isHex64,
  isConversationId,
  isRandomId,
  isId,
  checkId,
  isDeviceId,
  isUserId,
  isEventId,
  randomId,
  deviceIdOf,
  userIdOf,
  eventIdOf,
  conversationIdOf,
  peersOf,
  fingerprintRows,
};
