import { b64u, fail, isB64u, unb64u } from './canonical.js';
import { isHex64, isRandomId } from './ids.js';
import { isChat } from './chat-entry.js';

const TOKEN_BYTES = 32;
const KEY_BYTES = 32;
const WATCH = '/watch.html';
const MAX_PAGE = 256;
const MAX_LINKS = 512;

const checkLinkHash = (hash) => {
  if (hash?.length !== 43 || !isB64u(hash, TOKEN_BYTES)) fail('files/invalid');
};

const linkMessage = (error) => {
  const code = typeof error?.code === 'string' ? error.code : error?.message;
  switch (code) {
    case 'files/limit':
      return `You have ${MAX_LINKS} links. Withdraw one to make another.`;
    case 'files/size':
      return 'Check the video size. It must be between 1 byte and 256 GiB.';
    case 'file/quota':
      return 'Browser storage is full. Free some space and try again.';
    case 'chats/rate':
    case 'blob/busy':
      return 'The node is busy. Try again later.';
    case 'sync/offline':
      return 'Check your connection and try again.';
    case 'auth/required':
    case 'files/no-access':
    case 'admission/required':
      return 'You need an account accepted by this node.';
    case 'auth/denied':
    case 'auth/revoked':
      return 'Use a full device that has access to this account.';
    case 'files/missing':
    case 'files/unknown':
    case 'files/unavailable':
    case 'recordings/unavailable':
    case 'file/unavailable':
      return 'This video is unavailable.';
    default:
      return 'There was a problem with this video link. Try again.';
  }
};

const isKey = (key) => key === '' || isB64u(key, KEY_BYTES);

const isDetails = (details) => details === '' || isHex64(details);

const newToken = () =>
  b64u(crypto.getRandomValues(new Uint8Array(TOKEN_BYTES)));

const tokenHashOf = async (token) => {
  if (!isB64u(token, TOKEN_BYTES)) fail('files/invalid');
  const bytes = unb64u(token, TOKEN_BYTES);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return b64u(new Uint8Array(digest));
};

const linkUrlOf = ({ blob, token, key, details = '' }) => {
  const isLink =
    isHex64(blob) &&
    isB64u(token, TOKEN_BYTES) &&
    isKey(key) &&
    isDetails(details);
  if (!isLink) fail('files/invalid');
  return `${WATCH}#${blob}.${token}.${key}.${details}`;
};

const chatUrlOf = ({ chat, operation, blob, details = '' }) => {
  const isEntry =
    isChat(chat) &&
    isRandomId(operation) &&
    isHex64(blob) &&
    isDetails(details);
  if (!isEntry) fail('files/invalid');
  const query = new URLSearchParams({ chat, message: operation, blob });
  query.set('details', details);
  return `${WATCH}?${query}`;
};

const parseLink = (hash) => {
  const parts = typeof hash === 'string' ? hash.replace(/^#/, '') : '';
  const [blob, token, key, details, extra] = parts.split('.');
  const isLink =
    extra === undefined &&
    isHex64(blob) &&
    isB64u(token, TOKEN_BYTES) &&
    isKey(key ?? '-') &&
    isDetails(details ?? '-');
  return isLink ? { blob, token, key, details } : null;
};

const parseChatUrl = (search) => {
  const query = new URLSearchParams(search);
  const chat = query.get('chat') ?? '';
  const operation = query.get('message') ?? '';
  const blob = query.get('blob') ?? '';
  const details = query.get('details') ?? '';
  const isEntry =
    isChat(chat) &&
    isRandomId(operation) &&
    isHex64(blob) &&
    isDetails(details);
  return isEntry ? { chat, operation, blob, details } : null;
};

const createLinkClient = ({ files }) => ({
  create: async ({ blob, operation, key, details = '' }) => {
    const token = newToken();
    const hash = await tokenHashOf(token);
    const url = linkUrlOf({ blob, token, key, details });
    const made = await files.link({ digest: blob, operation, hash });
    return { url, hash: made.hash, created: made.created };
  },
  list: async ({ after = '', limit = 64 } = {}) => {
    if (after !== '') checkLinkHash(after);
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE) {
      fail('files/invalid');
    }
    return files.links({ after, limit });
  },
  withdraw: async (hash) => {
    checkLinkHash(hash);
    return files.unlink({ hash });
  },
});

export { MAX_LINKS, checkLinkHash, linkMessage };
export { TOKEN_BYTES, newToken, tokenHashOf, linkUrlOf, chatUrlOf };
export { parseLink, parseChatUrl, createLinkClient };
