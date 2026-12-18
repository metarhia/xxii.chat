interface KeyPosition {
  seq: number;
  commit: string;
  author: string;
  accounts: [string, number][];
  broken: string;
  refused: string;
}

interface DirectKeys {
  place(scope: string, entry: KeyPosition): Promise<void>;
  choose(
    scope: string,
    members: string[],
    numbers: Map<string, number>,
  ): Promise<KeyPosition | null>;
}

declare function createDirectKeys(storage: object): DirectKeys;

export { DirectKeys, KeyPosition, createDirectKeys };
