const prefixed = (value, prefix) => {
  if (typeof value !== 'string') return '';
  let name = value.trim();
  if (!name) return '';
  while (name.startsWith(prefix)) name = name.slice(1).trimStart();
  return prefix + name;
};

const userName = (nick) => prefixed(nick, '@');

const NAME_MARK = 6;
const CAPITALS = 'АВЕКМНОРСТУХІЈЅΑΒΕΖΗΙΚΜΝΟΡΤΥΧ';
const LATIN_CAPITALS = 'ABEKMHOPCTYXIJSABEZHIKMNOPTYX';
const LOOKS = 'аеорсухіјѕԁӏαονρτκι';
const LIKE = 'aeopcyxijsdlaovptki';

const latinOf = (text, from, to) =>
  Array.from(text, (char) => to[from.indexOf(char)] ?? char).join('');

const nameKey = (name) => {
  const plain = userName(name).slice(1).normalize('NFKC');
  const letters = plain.replace(/\p{Cf}/gu, '');
  const capitals = latinOf(letters, CAPITALS, LATIN_CAPITALS).toLowerCase();
  return latinOf(capitals, LOOKS, LIKE).replace(/\s+/g, ' ');
};

const addName = (book, name, id) => {
  const key = nameKey(name);
  book.set(key, (book.get(key) ?? new Set()).add(id));
};

const markedName = (id, name, trusted, books) => {
  const key = nameKey(name);
  const isTrusted = trusted.has(id);
  const isOther = (other) => other !== id && (!isTrusted || trusted.has(other));
  const holders = books.flatMap((book) => Array.from(book.get(key) ?? []));
  const isClash = holders.some(isOther);
  return isClash ? `${name} ·${id.slice(0, NAME_MARK)}` : name;
};

const channelName = ({ entity, name }) =>
  prefixed(name, entity === 'feed' ? '#' : '!');

export { userName, channelName, addName, markedName };
