import type { LinkAddress } from './file-shares.js';

type ShownLink = Pick<LinkAddress, 'hash' | 'url'>;

/** What the dialog asks of the worker for one file. */
interface ShareLinks {
  active?(): boolean;
  list(): Promise<ShownLink[]>;
  /** null while the file is not yet stored on the own node. */
  make(): Promise<LinkAddress | null>;
  /** Links again a link the node has not taken yet. */
  show(hash: string): Promise<LinkAddress | null>;
  withdraw(hash: string): Promise<boolean>;
}

/** Opens the dialog that makes, copies and withdraws links of a file. */
declare function openShareLinks(
  name: string,
  links: ShareLinks,
): HTMLDialogElement;

export { ShownLink, ShareLinks, openShareLinks };
