import { MAX_FILE_SIZE } from './chat.js';
import { isHex64 } from './ids.js';

const TRANSFER_MS = 8_000;
const MAX_TRANSFERS = 4;

const validToken = (value) =>
  typeof value === 'string' && value.length > 0 && value.length <= 128;

const fileOf = (input) => {
  const { attachment, checksum, size } = input ?? {};
  if (
    !validToken(attachment) ||
    !isHex64(checksum) ||
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > MAX_FILE_SIZE
  ) {
    return null;
  }
  return { attachment, checksum, size };
};

export { TRANSFER_MS, MAX_TRANSFERS, validToken, fileOf };
