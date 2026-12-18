import type { FileItem } from './chat-entry.js';

interface AuthorPicture {
  picture: FileItem;
  /** The opId of the `profile` entry that holds the picture. */
  op: string;
}

interface ProfilesUnit {
  profiles(args: { chat: string; authors: string[] }): Promise<{
    items: { userId: string; picture: FileItem | null; op: string }[];
  }>;
  on(
    name: 'profiles',
    listener: (event: {
      chat: string;
      items: { userId: string; picture: FileItem | null; op: string }[];
    }) => void,
  ): void;
}

/** Newest pictures of authors per list, asked from the worker in batches. */
declare class AuthorPictures {
  constructor(changed: () => void);
  bind(api: ProfilesUnit): void;
  clear(): void;
  /** The picture, or null while it is asked or when there is none. */
  of(scope: string, userId: string): AuthorPicture | null;
}

export { AuthorPicture, ProfilesUnit, AuthorPictures };
