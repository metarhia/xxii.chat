import { fail, b64u, unb64u, isB64u } from './canonical.js';
import { sign, verify } from './suite.js';

const OPERATION_MAX_BYTES = 70000;
const PURPOSES = ['operation', 'conversation', 'leave-request'];

const signOperation = async (signPrivate, body, purpose = 'operation') => {
  const bytes = await sign(signPrivate, purpose, body, OPERATION_MAX_BYTES);
  return b64u(bytes);
};

const verifySignature = (publicKey, body, signature, purpose = 'operation') => {
  if (!PURPOSES.includes(purpose)) fail('operation/purpose');
  if (!isB64u(signature, 64)) return Promise.resolve(false);
  const bytes = unb64u(signature, 64);
  return verify(publicKey, purpose, body, bytes, OPERATION_MAX_BYTES);
};

export { signOperation, verifySignature };
