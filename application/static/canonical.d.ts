type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

declare const PURPOSES: Set<string>;
declare const MAX_DEPTH: number;

declare function coded(code: string): Error & { code: string };
declare function fail(code: string): never;
declare function utf8(text: string): Uint8Array;
declare function concat(...parts: Uint8Array[]): Uint8Array;
declare function b64u(bytes: Uint8Array): string;
declare function unb64u(text: string, length?: number): Uint8Array;
declare function hex(bytes: Uint8Array): string;
declare function unhex(text: string, length?: number): Uint8Array;
declare function isB64u(text: unknown, length?: number): boolean;
declare function isHex(text: unknown, length?: number): boolean;
declare function canonicalText(value: unknown): string;
declare function canonical(value: unknown, maxBytes?: number): Uint8Array;
declare function parseCanonical(
  input: string | Uint8Array,
  maxBytes?: number,
): Json;
declare function prefix(purpose: string): Uint8Array;
declare function domainBytes(purpose: string, bytes: Uint8Array): Uint8Array;
declare function signedBytes(
  purpose: string,
  body: unknown,
  maxBytes?: number,
): Uint8Array;
declare function isUserText(
  text: unknown,
  maxBytes: number,
  maxPoints: number,
): boolean;
declare function isPlainObject(value: unknown): boolean;
declare function hasExactKeys(value: unknown, names: string[]): boolean;
declare function isCount(value: unknown, max?: number): boolean;

export {
  Json,
  PURPOSES,
  MAX_DEPTH,
  coded,
  fail,
  utf8,
  concat,
  b64u,
  unb64u,
  hex,
  unhex,
  isB64u,
  isHex,
  canonicalText,
  canonical,
  parseCanonical,
  prefix,
  domainBytes,
  signedBytes,
  isUserText,
  isPlainObject,
  hasExactKeys,
  isCount,
};
