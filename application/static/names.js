const prefixed = (value, prefix) => {
  if (typeof value !== 'string') return '';
  let name = value.trim();
  if (!name) return '';
  while (name.startsWith(prefix)) name = name.slice(1).trimStart();
  return prefix + name;
};

const userName = (nick) => prefixed(nick, '@');

const channelName = ({ entity, name }) =>
  prefixed(name, entity === 'feed' ? '#' : '!');

export { userName, channelName };
