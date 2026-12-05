import { fail, utf8, concat, b64u, prefix } from './canonical.js';
import {
  randomBytes,
  hkdf,
  seedToPkcs8,
  importPrivate,
  publicOf,
} from './suite.js';
import { keyPairFromSeed } from './hpke.js';

const SECRET_BYTES = 32;
const NONE = new Uint8Array(0);

const keyInfo = (label) => concat(prefix('recovery-key'), utf8(label));

const deriveKeys = async (secret) => {
  if (secret.length !== SECRET_BYTES) fail('recovery/secret');
  const signSeed = await hkdf(secret, NONE, keyInfo('sign'), 32);
  const encSeed = await hkdf(secret, NONE, keyInfo('enc'), 32);
  const pkcs8 = seedToPkcs8('ed25519', signSeed);
  const signing = {
    privateKey: await importPrivate('ed25519', pkcs8),
    publicKey: await publicOf('ed25519', pkcs8),
  };
  const agreement = await keyPairFromSeed(encSeed);
  return { sign: signing, enc: agreement };
};

const registrationOf = (keys, withEnc = true) => ({
  sign: keys.sign.publicKey,
  enc: withEnc ? keys.enc.publicKey : null,
});

const payloadOf = (keys, withEnc = true) => ({
  sign: b64u(keys.sign.publicKey),
  enc: withEnc ? b64u(keys.enc.publicKey) : null,
});

const createCredential = async () => {
  const secret = randomBytes(SECRET_BYTES);
  const keys = await deriveKeys(secret);
  return { secret, keys };
};

export {
  SECRET_BYTES,
  deriveKeys,
  registrationOf,
  payloadOf,
  createCredential,
};
