import { mayRead } from './mesh-rules.js';
import { chatOf, isChat } from './chat-entry.js';
import { isDeviceId, isHex64, isRandomId, isUserId } from './ids.js';

const isGroup = (scope) =>
  isChat(scope) &&
  chatOf(scope).kind === 'chat' &&
  chatOf(scope).mode !== 'open';

const isClosedGroup = (scope) =>
  isGroup(scope) && chatOf(scope).mode === 'closed';

const isLink = ({ device, userId, operation, blob }) =>
  isDeviceId(device) &&
  isUserId(userId) &&
  isRandomId(operation) &&
  isHex64(blob);

const createFileRights = (options) => {
  const { local, lists, peerOf, isBlocked, isPending } = options;

  const isBeforeJoining = async (roster, link, member) => {
    const { scope: chat, operation, blob } = link;
    if (!isClosedGroup(chat)) return false;
    try {
      if (await isPending({ chat, operation, blob })) return false;
      const seq = await roster.seqOf(chat, operation);
      return seq === null || seq < member.since;
    } catch {
      return true;
    }
  };

  const isRefused = async (own, userId) => {
    if (userId === own.userId) return false;
    return isBlocked(userId);
  };

  return async (link) => {
    const { device, userId, scope } = link;
    const own = local();
    const roster = lists();
    if (own === null || roster === null || !isLink(link)) return false;
    if (await isRefused(own, userId)) return false;
    const peer = await peerOf(userId, device);
    if (peer === null) return false;
    const member = isGroup(scope) ? await roster.member(scope, userId) : null;
    if (!mayRead({ local: own, peer, chat: scope, member })) return false;
    const isEarly = await isBeforeJoining(roster, link, member);
    return !isEarly;
  };
};

export { createFileRights };
