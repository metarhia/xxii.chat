import type { Home } from './node-home.js';

interface Invitation {
  v: 3;
  userId: string;
  home: Home;
  token: string;
  expires: number;
}

declare function createToken(): Promise<{ token: string; hash: string }>;
declare function invitationLink(data: Invitation, now?: number): string;
declare function readInvitation(
  link: string,
  own: string,
  now?: number,
): Invitation;

/** The `#contact=` link of the address, '' without; takes it out at once. */
declare function takeContactFragment(
  where?: Pick<Location, 'hash' | 'href' | 'pathname' | 'search'>,
  past?: Pick<History, 'state' | 'replaceState'>,
): string;

export {
  Invitation,
  createToken,
  invitationLink,
  readInvitation,
  takeContactFragment,
};
