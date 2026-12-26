import { b64u, canonical, fail, hasExactKeys, isB64u } from './canonical.js';
import { parseCanonical, unb64u } from './canonical.js';
import { TOKEN_BYTES, isUserId, newToken, tokenHashOf } from './ids.js';
import { isHome } from './node-home.js';

const WEEK = 7 * 86400000;
const LIMIT = 2048;
const PREFIX = '/#contact=';
const FIELDS = ['v', 'userId', 'home', 'token', 'expires'];
const INVALID = 'conversation/invalid';

const createToken = async () => {
  const token = newToken();
  return { token, hash: await tokenHashOf(token) };
};

const invitationLink = (data, now = Date.now()) => {
  if (!hasExactKeys(data, FIELDS)) fail(INVALID);
  const { v, userId, home, token, expires } = data;
  if (v !== 3 || !isUserId(userId) || !isHome(home)) fail(INVALID);
  if (!home.endpoint.startsWith('https://')) fail(INVALID);
  if (token?.length !== 43 || !isB64u(token, TOKEN_BYTES)) fail(INVALID);
  if (
    !Number.isSafeInteger(expires) ||
    expires <= now ||
    expires > now + WEEK
  ) {
    fail(INVALID);
  }
  return home.endpoint + PREFIX + b64u(canonical(data, LIMIT));
};

const readInvitation = (link, own, now = Date.now()) => {
  const max = 256 + PREFIX.length + Math.ceil((LIMIT * 4) / 3);
  if (typeof link !== 'string' || link.length > max) fail(INVALID);
  try {
    const start = link.indexOf(PREFIX);
    if (start < 0 || start > 256) fail(INVALID);
    const bytes = unb64u(link.slice(start + PREFIX.length));
    const data = parseCanonical(bytes, LIMIT);
    if (invitationLink(data, now) !== link || data.userId === own) {
      fail(INVALID);
    }
    return data;
  } catch {
    return fail(INVALID);
  }
};

// The token leaves the address bar and the history entry at once, before
// an account opens or the link is checked
const takeContactFragment = (
  where = globalThis.location,
  past = globalThis.history,
) => {
  const hash = where?.hash ?? '';
  if (!hash.startsWith(PREFIX.slice(1))) return '';
  const link = where.href;
  past.replaceState(past.state, '', where.pathname + where.search);
  return link;
};

export { createToken, invitationLink, readInvitation, takeContactFragment };
