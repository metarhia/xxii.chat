import { hex } from './canonical.js';

const hexOf = (data) => hex(new Uint8Array(data));

const sha256Hex = async (data) =>
  hexOf(await crypto.subtle.digest('SHA-256', data));

export { hexOf, sha256Hex };
