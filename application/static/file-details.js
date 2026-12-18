import {
  fail,
  utf8,
  isB64u,
  isCount,
  isUserText,
  hasExactKeys,
  canonical,
  canonicalText,
  parseCanonical,
} from './canonical.js';
import { blobIdOf, sealBlob, openBlob, readBlob } from './file-manifest.js';

const MAX_DETAILS = 128 * 1024;
const MAX_POSTER = 24 * 1024;
const MAX_TIME = 1000 * 60 * 60 * 48;
const MAX_CHAPTERS = 100;
const MAX_CUES = 10000;
const MIME =
  /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/;
const NAMES = [
  'name',
  'mime',
  'duration',
  'description',
  'poster',
  'chapters',
  'cues',
];

const isTime = (time) => isCount(time, MAX_TIME);

const isText = (text, points) =>
  text === '' || isUserText(text, points * 4, points);

const isChapter = (chapter) =>
  hasExactKeys(chapter, ['at', 'title']) &&
  isTime(chapter.at) &&
  isUserText(chapter.title, 640, 160);

const isCue = (cue) =>
  hasExactKeys(cue, ['start', 'end', 'text']) &&
  isTime(cue.start) &&
  isTime(cue.end) &&
  cue.start < cue.end &&
  isUserText(cue.text, 4800, 1200);

const isList = (list, max, check) =>
  Array.isArray(list) && list.length <= max && list.every(check);

const isPoster = (poster) =>
  poster === '' ||
  (isB64u(poster) && Math.floor((poster.length * 3) / 4) <= MAX_POSTER);

const checkDetails = (details) => {
  if (!hasExactKeys(details, NAMES)) fail('file/details');
  const { name, mime, duration, description, poster } = details;
  const isHead =
    isUserText(name, 640, 160) &&
    typeof mime === 'string' &&
    MIME.test(mime) &&
    isTime(duration) &&
    isText(description, 2000) &&
    isPoster(poster);
  const isTracks =
    isList(details.chapters, MAX_CHAPTERS, isChapter) &&
    isList(details.cues, MAX_CUES, isCue);
  if (!isHead || !isTracks) fail('file/details');
  if (utf8(canonicalText(details)).length > MAX_DETAILS) fail('file/details');
  return details;
};

const createDetails = (value) =>
  checkDetails({
    name: value.name,
    mime: value.mime,
    duration: value.duration ?? 0,
    description: value.description ?? '',
    poster: value.poster ?? '',
    chapters: value.chapters ?? [],
    cues: value.cues ?? [],
  });

const sealDetails = async ({ fileKey = null, details }) => {
  const plaintext = canonical(checkDetails(details), MAX_DETAILS);
  const text = fileKey
    ? await sealBlob(fileKey, 'file-details', plaintext)
    : canonicalText(details);
  return { text, id: await blobIdOf(utf8(text)) };
};

const openDetails = async ({ fileKey = null, text, id }) => {
  const { record } = await readBlob(text, id);
  const isSealed = Object.hasOwn(record ?? {}, 'ct');
  if (isSealed !== Boolean(fileKey)) fail('file/details');
  if (!isSealed) return checkDetails(record);
  const code = 'file/details';
  const plaintext = await openBlob(fileKey, 'file-details', record, code);
  return checkDetails(parseCanonical(plaintext, MAX_DETAILS));
};

export { MAX_DETAILS };
export { createDetails, sealDetails, openDetails };
