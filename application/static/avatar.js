import { fileUrlOf } from './file-playback.js';
import { isFileItem } from './personal-registry.js';
import { personalScope } from './scopes.js';

const hueOf = (id) => {
  let hash = 0;
  for (const char of id) hash = (hash * 33 + char.charCodeAt(0)) % 360;
  return hash;
};

const peerOf = (endpoint) => {
  const index = endpoint.indexOf(':');
  if (index <= 0) return endpoint;
  return endpoint.slice(0, index);
};

const colorOf = (endpoint) => {
  const peer = endpoint ? peerOf(endpoint) : 'guest';
  return `hsl(${hueOf(peer)} 42% 32%)`;
};

const initialsOf = (name) => {
  const text =
    typeof name === 'string' ? name.trim().replace(/^(?:@\s*)+/, '') : '';
  if (text === '') return '?';
  const parts = text.split(/\s+/);
  const first = parts[0];
  const second = parts[1];
  if (!second) return first.slice(0, 2).toUpperCase();
  return `${first[0]}${second[0]}`.toUpperCase();
};

const PHOTO_NAME = 'profile.jpg';
const PHOTO_SIDE = 128;
const MAX_IMPORT = 10 * 1024 * 1024;
const MAX_PHOTO = 18 * 1024;
const JPEG = 'image/jpeg';
const PROFILE_PHOTO = /^\/protected-files\/[0-9a-f]{64}\/profile\.jpg$/;
const PHOTO_TYPES = [
  JPEG,
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
];

const avatarOf = async (file) => {
  if (!PHOTO_TYPES.includes(file.type) || file.size > MAX_IMPORT) {
    throw new Error('Choose a JPEG, PNG, WebP, GIF, or AVIF up to 10 MB.');
  }
  const image = await globalThis.createImageBitmap(file).catch(() => null);
  if (!image) throw new Error('This image could not be opened.');
  try {
    const canvas = document.createElement('canvas');
    canvas.width = PHOTO_SIDE;
    canvas.height = PHOTO_SIDE;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This browser could not prepare the photo.');
    const { width, height } = image;
    const side = Math.min(width, height);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, PHOTO_SIDE, PHOTO_SIDE);
    const x = (width - side) / 2;
    const y = (height - side) / 2;
    ctx.drawImage(image, x, y, side, side, 0, 0, PHOTO_SIDE, PHOTO_SIDE);
    const avatar = await new Promise((resolve) => {
      canvas.toBlob(resolve, JPEG, 0.82);
    });
    if (!avatar?.size || avatar.size > MAX_PHOTO || avatar.type !== JPEG) {
      throw new Error('This photo could not be saved.');
    }
    return avatar;
  } finally {
    image.close();
  }
};

const avatarUrlOf = (avatar, userId, operation) => {
  if (!isFileItem(avatar)) return '';
  const scope = personalScope(userId);
  const { blob, size } = avatar;
  return fileUrlOf(blob, PHOTO_NAME, scope, JPEG, size, operation);
};

const isPersonalPhoto = (url, origin) => {
  if (!origin || !url.startsWith('/protected-files/')) return false;
  const parsed = URL.parse(url, origin);
  return parsed !== null && PROFILE_PHOTO.test(parsed.pathname);
};

const showPhoto = (element, url) => {
  if (typeof url !== 'string') return false;
  const origin = globalThis.location?.origin;
  const personal = isPersonalPhoto(url, origin);
  const hosted = origin && url.startsWith(`blob:${origin}/`);
  if (!personal && !hosted) return false;
  if (element.firstElementChild?.getAttribute('src') === url) return true;
  const image = element.ownerDocument.createElement('img');
  image.alt = '';
  image.src = url;
  element.replaceChildren(image);
  return true;
};

export { peerOf, colorOf, initialsOf };
export { avatarOf, avatarUrlOf, PHOTO_NAME, PHOTO_SIDE, showPhoto };
