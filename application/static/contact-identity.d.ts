import type { MergeAddresses } from './enrollment-merge.js';

type Continuity = 'extends' | 'same' | 'fork' | 'unknown';
type ContactState = 'new' | 'verified' | 'changed';

interface UserEntry {
  nick: string;
  head: string;
  state: ContactState;
  devices: string[];
  changed: string;
}

interface ContactBook {
  users: Record<string, UserEntry>;
}

interface Notice {
  kind: 'changed';
  userId: string;
  nick: string;
}

interface Observation {
  userId: string;
  deviceId: string;
  head: string;
  continuity: Continuity;
  nick?: string;
}

declare const MAX_CONTACTS: number;
declare const MAX_DEVICES: number;

declare function emptyBook(): ContactBook;
declare function observe(
  book: ContactBook,
  event: Observation,
): { book: ContactBook; notice: Notice | null };
declare function verify(book: ContactBook, userId: string): ContactBook;
declare function trustOf(
  book: ContactBook,
  userId: string,
): ContactState | 'unknown';
declare function needsVerification(book: ContactBook, userId: string): boolean;
declare function contactsOf(book: ContactBook): Array<{
  userId: string;
  nick: string;
  devices: number;
  state: ContactState;
}>;
declare function addressesOf(
  book: ContactBook,
  owner: string,
): MergeAddresses | null;

export {
  Continuity,
  ContactState,
  UserEntry,
  ContactBook,
  Notice,
  Observation,
  MAX_CONTACTS,
  MAX_DEVICES,
  emptyBook,
  observe,
  verify,
  trustOf,
  needsVerification,
  contactsOf,
  addressesOf,
};
