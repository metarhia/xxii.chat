interface PairingKeys {
  macA: Uint8Array;
  macB: Uint8Array;
  encAB: Uint8Array;
  encBA: Uint8Array;
  sas: string;
}

interface Terms {
  kind: 'full' | 'storage';
  admission: string;
}

declare function transcriptOf(fields: unknown): Promise<Uint8Array>;
declare function termsTranscript(
  base: Uint8Array,
  terms: Terms,
  rev: number,
): Promise<Uint8Array>;
declare function commitOf(fields: unknown): Promise<Uint8Array>;
declare function deriveKeys(options: {
  privateKey: CryptoKey;
  peerPublic: Uint8Array;
  secret: Uint8Array | null;
  base: Uint8Array;
}): Promise<PairingKeys>;
declare function proofMac(
  key: Uint8Array,
  base: Uint8Array,
): Promise<Uint8Array>;
declare function verifyProofMac(
  key: Uint8Array,
  base: Uint8Array,
  mac: Uint8Array,
): Promise<boolean>;
declare function approveMac(
  key: Uint8Array,
  terms: Uint8Array,
): Promise<Uint8Array>;
declare function verifyApproveMac(
  key: Uint8Array,
  terms: Uint8Array,
  mac: Uint8Array,
): Promise<boolean>;
declare function sealInner(
  key: Uint8Array,
  id: string,
  direction: string,
  counter: number,
  inner: unknown,
): Promise<{ v: number; t: 'sealed'; id: string; n: number; ct: string }>;
declare function openInner(
  key: Uint8Array,
  record: { id: string; n: number; ct: string },
  direction: string,
): Promise<Uint8Array>;

export {
  PairingKeys,
  Terms,
  transcriptOf,
  termsTranscript,
  commitOf,
  deriveKeys,
  proofMac,
  verifyProofMac,
  approveMac,
  verifyApproveMac,
  sealInner,
  openInner,
};
