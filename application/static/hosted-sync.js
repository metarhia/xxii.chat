import { userFieldOf } from './authorship-rules.js';
import { createHash } from './globalstorage.js';
import { isHostedPhoto } from './hosted-profile-photo.js';

const SCOPE = /^hosted:(chat|feed):([a-z0-9-]{1,64})$/;
const CHILDREN = ['file', 'vote', 'reaction', 'profile-photo', 'message'];
const encoder = new TextEncoder();

const hostedRules = (scopes, operations, { userId, channels = true } = {}) => {
  const rules = [];
  for (const scope of scopes) {
    const target = SCOPE.exec(scope);
    if (!target) continue;
    const [, channel, id] = target;
    const base = { scopes: [scope], operations };
    const ruleFor = (entity, fields = {}) => {
      if (userId !== undefined) fields[userFieldOf(entity)] = userId;
      return { ...base, entities: [entity], fields };
    };
    if (channels) rules.push({ ...ruleFor(channel), ids: [id] });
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

const hashOf = (fields) =>
  createHash('sha256')
    .update(encoder.encode(JSON.stringify(fields)))
    .digest('hex');

const validHostedPhoto = (record, data) =>
  isHostedPhoto(record, data) &&
  record.id === `photo-${hashOf([record.scope, data.author])}`;

export { hostedRules, validHostedPhoto };
