import { userFieldOf } from './authorship-rules.js';
import { isProfilePhotoReference } from './hosted-profile-photo.js';

const SCOPE = /^hosted:(chat|feed):([a-z0-9-]{1,64})$/;
const CHILDREN = ['file', 'vote', 'reaction', 'profile-photo', 'message'];

const hostedRules = (scopes, operations, { userId, channels = true } = {}) => {
  const rules = [];
  for (const scope of scopes) {
    const target = SCOPE.exec(scope);
    if (!target) continue;
    const [, channel, id] = target;
    const base = { scope };
    for (const operation of operations) base[operation] = true;
    const ruleFor = (entity, fields = {}) => {
      if (userId !== undefined) fields[userFieldOf(entity)] = userId;
      return { ...base, entity, fields };
    };
    if (channels) rules.push(ruleFor(channel, { externalId: id }));
    for (const entity of CHILDREN) rules.push(ruleFor(entity, { chat: id }));
    if (channel === 'feed') {
      rules.push(ruleFor('post', { feed: id }));
    } else {
      rules.push(ruleFor('call', { chat: id }));
      rules.push(ruleFor('recording', { chat: id }));
    }
  }
  return rules;
};

const validHostedPhoto = isProfilePhotoReference;

export { hostedRules, validHostedPhoto };
