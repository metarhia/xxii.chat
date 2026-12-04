const MAX_TEXT = 20000;
const MAX_MENTIONS = 64;
const MAX_FILES = 16;
const MAX_SEEN = 32;
const MAX_NAME = 256;
const MAX_ID = 128;
const PREFIX = 'd-';
const DEVICE = /^[A-Za-z0-9_-]{1,64}$/;

const isInt = (value) => Number.isSafeInteger(value) && value >= 0;

const isText = (value, max) => typeof value === 'string' && value.length <= max;

const isMention = (item) =>
  Array.isArray(item) &&
  item.length === 2 &&
  isText(item[0], MAX_ID) &&
  isText(item[1], MAX_NAME);

const isFile = (item) =>
  typeof item === 'object' &&
  item !== null &&
  isText(item.id, MAX_ID) &&
  isText(item.name ?? '', MAX_NAME);

const isSeen = (seen) => {
  if (typeof seen !== 'object' || seen === null || Array.isArray(seen)) {
    return false;
  }
  const names = Object.keys(seen);
  const isNames =
    names.length <= MAX_SEEN && names.every((n) => DEVICE.test(n));
  return isNames && names.every((name) => isInt(seen[name]));
};

const isVersion = (value) => {
  if (typeof value !== 'object' || value === null) return false;
  const { v, at, text, mentions, reply, files, seen, cleared } = value;
  const isMeta = isInt(v) && v > 0 && isInt(at) && isSeen(seen);
  const isBody = isText(text, MAX_TEXT) && isText(reply, MAX_ID);
  const isLists =
    Array.isArray(mentions) &&
    mentions.length <= MAX_MENTIONS &&
    mentions.every(isMention) &&
    Array.isArray(files) &&
    files.length <= MAX_FILES &&
    files.every(isFile);
  return isMeta && isBody && isLists && typeof cleared === 'boolean';
};

const fieldOf = (device) => `${PREFIX}${device}`;

const versionsOf = (value) => {
  const versions = [];
  if (typeof value !== 'object' || value === null) return versions;
  for (const name of Object.keys(value)) {
    if (!name.startsWith(PREFIX)) continue;
    const device = name.slice(PREFIX.length);
    if (DEVICE.test(device) && isVersion(value[name])) {
      versions.push({ ...value[name], device });
    }
  }
  return versions;
};

const supersedes = (newer, older) =>
  newer.device !== older.device && (newer.seen[older.device] ?? 0) >= older.v;

const compareLatest = (a, b) => {
  if (a.at !== b.at) return b.at - a.at;
  if (a.device === b.device) return 0;
  return a.device < b.device ? -1 : 1;
};

const headsOf = (versions) =>
  versions.filter((one) => !versions.some((other) => supersedes(other, one)));

const nextOf = (versions, device, now, base) => {
  const own = versions.find((one) => one.device === device);
  const seen = { ...own?.seen };
  for (const one of versions) {
    if (one.device === device) continue;
    seen[one.device] = Math.max(seen[one.device] ?? 0, one.v);
  }
  const at = Math.max(now, (own?.at ?? 0) + 1);
  return { v: (own?.v ?? 0) + 1, at, seen, ...base };
};

const bodyOf = (input = {}) => ({
  text: input.text ?? '',
  mentions: input.mentions ?? [],
  reply: input.reply ?? '',
  files: input.files ?? [],
});

const isDraftSeed = (value) => isText(value, MAX_TEXT) && value.length > 0;

const resolveDraft = (value) => {
  const versions = versionsOf(value);
  const seed = value?.seed;
  if (versions.length === 0 && isDraftSeed(seed)) {
    const device = '';
    const base = { ...bodyOf({ text: seed }), cleared: false };
    const draft = nextOf([], device, 0, base);
    return { current: { ...draft, device }, conflicts: [] };
  }
  const heads = headsOf(versions);
  const live = heads.filter((head) => !head.cleared);
  const sorted = live.sort(compareLatest);
  const [current = null, ...conflicts] = sorted;
  return { current, conflicts };
};

const editDraft = (value, device, input, now) => {
  const body = bodyOf(input);
  const isEmpty = body.text === '' && body.files.length === 0;
  const base = { ...body, cleared: isEmpty };
  const version = nextOf(versionsOf(value), device, now, base);
  return { [fieldOf(device)]: version };
};

const clearDraft = (value, device, now) => editDraft(value, device, {}, now);

const resolveWith = (value, device, chosen, now) =>
  editDraft(value, device, chosen, now);

export { MAX_TEXT, PREFIX, DEVICE };
export { isVersion, fieldOf, versionsOf, supersedes, headsOf };
export { isDraftSeed };
export { resolveDraft, editDraft, clearDraft, resolveWith };
