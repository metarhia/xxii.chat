const hexOf = (data) =>
  Array.from(new Uint8Array(data), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');

const sha256Hex = async (data) =>
  hexOf(await crypto.subtle.digest('SHA-256', data));

export { hexOf, sha256Hex };
