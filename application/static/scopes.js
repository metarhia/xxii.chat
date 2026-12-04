import { fail } from './canonical.js';
import { checkId, isConversationId, isUserId, peersOf } from './ids.js';

const MAX_SCOPE_LENGTH = 136;

const personalScope = (userId) => `personal:${checkId('user', userId)}`;

const filesScope = (userId) => `files:${checkId('user', userId)}`;

const directScope = (conversation) =>
  `direct:${checkId('conversation', conversation)}`;

const parseScope = (text) => {
  const isText = typeof text === 'string' && text.length <= MAX_SCOPE_LENGTH;
  const at = isText ? text.indexOf(':') : -1;
  if (at < 1) return fail('scope/shape');
  const name = text.slice(0, at);
  const rest = text.slice(at + 1);
  if (name === 'personal' && isUserId(rest)) {
    return { text, class: 'personal', userId: rest };
  }
  if (name === 'files' && isUserId(rest)) {
    return { text, class: 'files', userId: rest };
  }
  if (name === 'direct' && isConversationId(rest)) {
    return { text, class: 'direct', conversation: rest };
  }
  return fail('scope/unknown');
};

const isScope = (text) => {
  try {
    parseScope(text);
    return true;
  } catch {
    return false;
  }
};

const participantsOf = (scope) => {
  if (scope.class !== 'direct') return [scope.userId];
  const { low, high } = peersOf(scope.conversation);
  return [low, high];
};

const involves = (scope, userId) => participantsOf(scope).includes(userId);

export {
  MAX_SCOPE_LENGTH,
  personalScope,
  filesScope,
  directScope,
  parseScope,
  isScope,
  participantsOf,
  involves,
};
