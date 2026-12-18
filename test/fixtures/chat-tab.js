'use strict';

const HOVER_SETTINGS = [
  'primaryHoverType=2',
  'availableHoverTypes=2',
  'primaryPointerType=4',
  'availablePointerTypes=4',
].join(',');

const CHAT_READY = `return Boolean(app.userId && app.deviceId &&
  app.chatsBound && app.windowOf(app.chat)?.loaded);`;

const CHAT_TOOLS = `
const { commentsOf } = await import('/chat-window.js');
const chatScope = (chat, post = '') =>
  post ? commentsOf(chat, post) : app.scopeOf(chat);
const chatSend = async (chat, content, options = {}) => {
  const { replyTo = '', quote = '', post = '' } = options;
  const body = { content, nick: app.username, timestamp: Date.now() };
  if (replyTo && (replyTo !== post || quote)) body.replyTo = replyTo;
  if (replyTo && quote) body.quote = quote;
  const mentions = options.mentions ?? JSON.parse(app.mentionTargets(content));
  const sorted = mentions.toSorted((a, b) => (a[0] < b[0] ? -1 : 1));
  if (sorted.length > 0) body.mentions = sorted;
  const args = { chat: chatScope(chat, post), type: 'message', body };
  return (await app.api.chat.send(args)).opId;
};
const chatPublish = async (feed, text) => {
  const lines = text.split('\\n');
  const title = lines[0].trim();
  const content = lines.slice(1).join('\\n').trim();
  const body = { title, content, nick: app.username, timestamp: Date.now() };
  const args = { chat: app.scopeOf(feed), type: 'message', body };
  return (await app.api.chat.send(args)).opId;
};
const chatFind = (content, entity = 'message') => {
  for (const opened of app.windows.values()) {
    for (const id of opened.keys(entity)) {
      if (opened.get(id).content === content) return id;
    }
  }
  return undefined;
};
const chatConfirmed = (content) => {
  const id = chatFind(content);
  return Boolean(id) && app.recordOf(id)?.status === 'confirmed';
};
const chatEntries = (entity, chat = app.chat) => {
  const opened = app.windowOf(chat);
  if (!opened) return [];
  return [...opened.keys(entity)].map((id) => ({ id, ...opened.get(id) }));
};
`;

const chatScript = (body) => `${CHAT_TOOLS}\n${body}`;

module.exports = { HOVER_SETTINGS, CHAT_READY, chatScript };
