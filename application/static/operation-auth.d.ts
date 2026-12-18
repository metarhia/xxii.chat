type OperationPurpose = 'operation' | 'conversation' | 'leave-request';

declare function signOperation(
  signPrivate: CryptoKey,
  body: object,
  purpose?: OperationPurpose,
): Promise<string>;

declare function verifySignature(
  publicKey: Uint8Array,
  body: object,
  signature: string,
  purpose?: OperationPurpose,
): Promise<boolean>;

export { OperationPurpose, signOperation, verifySignature };
