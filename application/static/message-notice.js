import { userName } from './names.js';
import { plainOf } from './markdown.js';
import { DEFAULTS } from './app-settings.js';
import { containerOf, isDeleted, isPair } from './chat.js';
import { ChatWindow } from './chat-window.js';
import { t } from './locale.js';

const TEXT_LIMIT = 100;
const TIMELINE = ['message', 'post'];

const bodyOf = (content, withText) => {
  if (!withText || typeof content !== 'string') {
    return t('notice.message.empty');
  }
  const text = plainOf(content).trim().slice(0, TEXT_LIMIT);
  return text === '' ? t('notice.message.empty') : text;
};

const kindOf = ({ isDirect, isReply, isMention, settings }) => {
  if (isMention && settings.notifyReplies) return 'mention';
  if (isDirect && settings.notifyDirect) return 'direct';
  if (isReply && settings.notifyReplies) return isDirect ? 'direct' : 'reply';
  return '';
};

const noticeOf = ({
  id,
  record,
  isReply: isReplyToMe,
  me,
  settings,
  names,
  isHidden,
  isMention,
  isFollowed,
  canDirect,
}) => {
  const chat = containerOf(record);
  const isOwn = record.author === me;
  if (chat === undefined || isOwn || isDeleted(record)) return null;
  if (isHidden?.(chat, record)) return null;
  const isDirect = isPair(chat);
  if (isDirect && canDirect?.(chat) === false) return null;
  const isReply =
    isReplyToMe ||
    Boolean(record.replyTo && isFollowed?.(chat, record.replyTo));
  const kind = kindOf({
    isDirect,
    isReply,
    isMention: isMention?.(record),
    settings,
  });
  if (kind === '') return null;
  const nick = userName(names.nick(record.author, record.nick, chat));
  let title = nick;
  if (kind === 'mention') {
    title = t('notice.message.mention', { nick, chat: names.chat(chat) });
  } else if (kind === 'reply') {
    title = t('notice.message.reply', { nick, chat: names.chat(chat) });
  }
  const body = bodyOf(record.content, settings.notifyText);
  const tag = `message:${id}`;
  return { type: 'xxii:notify', title, body, tag, chat, message: id };
};

const canNotify = () => {
  const isHidden = globalThis.document?.hidden === true;
  return isHidden && globalThis.Notification?.permission === 'granted';
};

const postNotice = async (notice) => {
  const worker = globalThis.navigator?.serviceWorker;
  if (!worker?.ready) return;
  const registration = await worker.ready;
  registration.active?.postMessage(notice);
};

const seenOf = (before) => before.last?.seq ?? before.read?.seq ?? 0;

const isFresh = (before, after) =>
  before !== undefined &&
  after.last !== null &&
  TIMELINE.includes(after.last.type) &&
  after.last.opId !== before.last?.opId &&
  after.last.seq > seenOf(before);

const unseenOf = ({ read }) => ({ read, last: null, replies: 0, mentions: 0 });

class MessageNotices {
  #queue = Promise.resolve();
  #isListed = false;
  #kept = new Map();

  constructor(hooks) {
    this.hooks = hooks;
  }

  listed() {
    this.#isListed = true;
  }

  #baseOf(known, after) {
    if (known === undefined) {
      return this.#isListed ? unseenOf(after) : undefined;
    }
    if (known.last !== null) return known;
    return this.#kept.get(after.chat) ?? unseenOf(known);
  }

  update(known, after) {
    const before = this.#baseOf(known, after);
    if (after.last !== null) this.#kept.set(after.chat, after);
    if (!isFresh(before, after) || !canNotify()) return;
    const { last } = after;
    const record = ChatWindow.of(after.chat, [last]).get(last.opId);
    if (!record) return;
    const { hooks } = this;
    const { replyTo } = record;
    const isFollowed =
      replyTo && hooks.isFollowed?.(containerOf(record), replyTo);
    const decide = (followed) =>
      noticeOf({
        id: last.opId,
        record,
        isReply: after.replies > before.replies,
        me: hooks.me(),
        settings: hooks.preferences?.() ?? DEFAULTS,
        names: hooks.names,
        isHidden: hooks.isHidden,
        isMention: () => after.mentions > before.mentions,
        isFollowed: () => followed === true,
        canDirect: hooks.canDirect,
      });
    this.#queue = this.#queue
      .then(async () => {
        const notice = decide(await isFollowed);
        if (notice) await postNotice(notice);
      })
      .catch(() => undefined);
  }
}

export { noticeOf, bodyOf, MessageNotices };
