import { fail, isCount } from './canonical.js';
import { isHashObject } from './metautil.js';

const VERSION = 2;
const PROFILES = ['full', 'lightweight', 'local'];
const MODES = ['on-demand', 'selected', 'full'];
const KINDS = ['file', 'image', 'video', 'audio', 'recording'];
const MAX_WINDOW = 16;
const MEDIA = /^(image|video|audio)\//;

const DEFAULTS = {
  v: VERSION,
  profile: 'full',
  mode: 'on-demand',
  selected: { kinds: [] },
  limits: { total: 0 },
  transfers: { window: 4 },
  publish: { recordings: false, media: false },
};

const merge = (base, patch) => {
  if (!isHashObject(patch)) return base;
  const result = { ...base };
  for (const name of Object.keys(base)) {
    if (!(name in patch)) continue;
    const isNested = isHashObject(base[name]);
    result[name] = isNested ? merge(base[name], patch[name]) : patch[name];
  }
  return result;
};

const normalizeSettings = (patch = {}, base = DEFAULTS) => {
  const next = merge(base, patch);
  if (!PROFILES.includes(next.profile)) fail('files/profile');
  if (!MODES.includes(next.mode)) fail('files/mode');
  const { kinds } = next.selected;
  const isKinds = Array.isArray(kinds) && kinds.every((k) => KINDS.includes(k));
  if (!isKinds) fail('files/selected');
  if (!isCount(next.limits.total)) fail('files/limits');
  const { window } = next.transfers;
  if (!isCount(window, MAX_WINDOW) || window < 1) fail('files/transfers');
  const { recordings, media } = next.publish;
  if (typeof recordings !== 'boolean' || typeof media !== 'boolean') {
    fail('files/publish');
  }
  return { ...next, v: VERSION, selected: { kinds: [...new Set(kinds)] } };
};

const kindOf = (mime) => MEDIA.exec(mime)?.[1] ?? 'file';

const isWanted = (file, settings) => {
  if (settings.profile !== 'full') return false;
  if (settings.mode === 'full') return true;
  if (settings.mode === 'on-demand') return false;
  return settings.selected.kinds.includes(kindOf(file.mime));
};

export { DEFAULTS, normalizeSettings, kindOf, isWanted };
