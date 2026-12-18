interface AgreementPair {
  privateKey: CryptoKey;
  publicKey: Uint8Array;
}

interface AccountSeeds {
  userId: string;
  /** The number of the newest account key. */
  number: number;
  /** `account-key/absent` for a number before the device or after it. */
  seed(number: number): Promise<Uint8Array>;
  current(): Promise<Uint8Array>;
}

declare function createSeeds(options: {
  texts: string[];
  deviceId: string;
  keys: AgreementPair;
}): Promise<AccountSeeds>;

export { AgreementPair, AccountSeeds, createSeeds };
