import { fail, isB64u } from './canonical.js';
import { TOKEN_BYTES, isHex64, isRandomId } from './ids.js';
import { isChat } from './chat-entry.js';

const KEY_BYTES = 32;
const WATCH = '/watch.html';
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

export { MAX_LINKS, checkLinkHash, linkMessage };
export { linkUrlOf, chatUrlOf };
export { parseLink, parseChatUrl };
