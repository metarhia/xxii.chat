import { fail } from './canonical.js';
import { checkId, isConversationId, isUserId } from './ids.js';

const MAX_SCOPE_LENGTH = 136;
const DIRECT = 'direct:';

const personalScope = (userId) => `personal:${checkId('user', userId)}`;

const directScope = (conversation) =>
  `${DIRECT}${checkId('conversation', conversation)}`;

const isDirectScope = (scope) => scope.startsWith(DIRECT);

const pairOfScope = (scope) => scope.slice(DIRECT.length);

const parseScope = (text) => {
  const isText = typeof text === 'string' && text.length <= MAX_SCOPE_LENGTH;
  const at = isText ? text.indexOf(':') : -1;
  if (at < 1) return fail('scope/shape');
  const name = text.slice(0, at);
  const rest = text.slice(at + 1);
  if (name === 'personal' && isUserId(rest)) {
    return { text, class: 'personal', userId: rest };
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

export { personalScope, directScope, isDirectScope, pairOfScope };
export { parseScope, isScope };
