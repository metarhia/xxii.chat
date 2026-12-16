const PREFIX = 'xxii:conflicts:';
const STRATEGIES = [
  'manual',
  'prefer-local',
  'prefer-remote',
  'keep-both',
  'custom',
  'prefer-authority',
];
const CHANGED = 'Conflict changed';

const LABELS = {
  manual: 'Edit the result by hand',
  'prefer-local': 'Keep this device version',
  'prefer-remote': 'Keep the other version',
  'keep-both': 'Keep both versions for now',
  custom: 'Use the collection rule',
  'prefer-authority': 'Keep the authority version',
};

const labelOf = ({ strategy, resolver }) =>
  strategy === 'custom' ? `Use the ${resolver} rule` : LABELS[strategy];

const REASONS = {
  '': 'The versions can be merged',
  conflict: 'The same fields changed in both versions',
  missing: 'The common starting version is gone',
  ambiguous: 'The versions have no single common starting version',
  unrelated: 'The versions share no history',
  limit: 'The history is too long to compare',
};

const ORIGINS = {
  local: 'This device',
  remote: 'Another device',
  unknown: 'Unknown source',
};

const preferenceKey = (entity) => PREFIX + entity;

const readJson = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const parsePreference = (text) => {
  if (typeof text !== 'string') return null;
  const { strategy, resolver } = readJson(text) ?? {};
  if (!STRATEGIES.includes(strategy)) return null;
  if (strategy === 'custom') {
    return typeof resolver === 'string' ? { strategy, resolver } : null;
  }
  return { strategy };
};

const formatPreference = ({ strategy, resolver }) =>
  JSON.stringify(strategy === 'custom' ? { strategy, resolver } : { strategy });

const mayBe = (heads, origin) =>
  heads.some((head) => [origin, 'unknown'].includes(head.origin));

const offeredStrategies = (conflict, context) => {
  const { hasAuthority, isAuthority, resolvers } = context;
  if (hasAuthority) {
    return isAuthority ? [{ strategy: 'prefer-authority' }] : [];
  }
  const { heads } = conflict;
  const offered = [{ strategy: 'manual' }];
  if (mayBe(heads, 'local')) offered.push({ strategy: 'prefer-local' });
  if (mayBe(heads, 'remote')) offered.push({ strategy: 'prefer-remote' });
  if (!conflict.kept) offered.push({ strategy: 'keep-both' });
  if (heads.length === 2) {
    for (const resolver of resolvers) {
      offered.push({ strategy: 'custom', resolver });
    }
  }
  return offered;
};

const isOffered = (offered, { strategy, resolver }) =>
  offered.some(
    (item) =>
      item.strategy === strategy &&
      (strategy !== 'custom' || item.resolver === resolver),
  );

const planFor = (saved, conflict, offered) => {
  if (!saved || saved.strategy === 'manual') return null;
  if (!isOffered(offered, saved)) return null;
  if (saved.strategy === 'keep-both' && conflict.kept) return null;
  const { strategy, resolver } = saved;
  return strategy === 'custom' ? { strategy, resolver } : { strategy };
};

const isChanged = (error) =>
  error?.code === 'ECONFLICT' && error.message === CHANGED;

const pathText = (path) =>
  path.length === 0 ? 'the whole record' : path.join('.');

export { PREFIX, STRATEGIES, LABELS, REASONS, ORIGINS, CHANGED };
export { preferenceKey, parsePreference, formatPreference };
export { offeredStrategies, isOffered, planFor, isChanged };
export { labelOf, pathText };
