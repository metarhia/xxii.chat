import { t } from './locale.js';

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
  manual: 'chat.conflict.strategy.manual',
  'prefer-local': 'chat.conflict.strategy.local',
  'prefer-remote': 'chat.conflict.strategy.remote',
  'keep-both': 'chat.conflict.strategy.both',
  custom: 'chat.conflict.strategy.custom',
  'prefer-authority': 'chat.conflict.strategy.authority',
};

const labelOf = ({ strategy, resolver }) =>
  strategy === 'custom'
    ? t('chat.conflict.strategy.rule', { resolver })
    : t(LABELS[strategy]);

const REASONS = {
  '': 'chat.conflict.reason.ok',
  conflict: 'chat.conflict.reason.conflict',
  missing: 'chat.conflict.reason.missing',
  ambiguous: 'chat.conflict.reason.ambiguous',
  unrelated: 'chat.conflict.reason.unrelated',
  limit: 'chat.conflict.reason.limit',
};

const ORIGINS = {
  local: 'chat.conflict.origin.local',
  remote: 'chat.conflict.origin.remote',
  unknown: 'chat.conflict.origin.unknown',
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
  path.length === 0 ? t('chat.conflict.whole') : path.join('.');

export { PREFIX, STRATEGIES, LABELS, REASONS, ORIGINS, CHANGED };
export { preferenceKey, parsePreference, formatPreference };
export { offeredStrategies, isOffered, planFor, isChanged };
export { labelOf, pathText };
