import type { KeyPair } from './suite.js';

type Envelope = [userId: string, number: number, enc: string, ct: string];

interface KeysBody {
  commit: string;
  envelopes: Envelope[];
  broken: string;
}

interface KeyMember {
  userId: string;
  number: number;
  public: string;
}

interface CheckKeysOptions {
  members: string[];
  numbers?: Map<string, number> | null;
}

interface OpenChatKeyOptions {
  scope: string;
  userId: string;
  pairOf(number: number): Promise<KeyPair>;
}

declare const KEY_BYTES: number;
declare const MAX_ACCOUNTS: number;

declare function commitOf(scope: string, key: Uint8Array): Promise<string>;
declare function checkKeys(
  body: unknown,
  options: CheckKeysOptions,
): asserts body is KeysBody;
declare function makeChatKey(
  scope: string,
  members: KeyMember[],
  broken?: string,
): Promise<{ body: KeysBody; key: Uint8Array }>;
declare function readKeysBody(body: unknown): string[];
declare function openChatKey(
  body: KeysBody,
  options: OpenChatKeyOptions,
): Promise<Uint8Array | null>;

export {
  Envelope,
  KeysBody,
  KeyMember,
  CheckKeysOptions,
  OpenChatKeyOptions,
  KEY_BYTES,
  MAX_ACCOUNTS,
  commitOf,
  checkKeys,
  makeChatKey,
  readKeysBody,
  openChatKey,
};
