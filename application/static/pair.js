import { isUserId as isStrongId, isConversationId as isPair } from './ids.js';

const pairOf = (a, b) => (a < b ? `${a}_${b}` : `${b}_${a}`);

const halvesOf = (value) => {
  if (!isPair(value)) return null;
  return [value.slice(0, 64), value.slice(65)];
};

const includes = (pair, id) => halvesOf(pair)?.includes(id) === true;

const otherOf = (pair, id) => {
  const halves = halvesOf(pair);
  if (halves === null || !halves.includes(id)) return '';
  return halves[0] === id ? halves[1] : halves[0];
};

const pairFor = (a, b) => {
  const isValid = isStrongId(a) && isStrongId(b) && a !== b;
  if (!isValid) return '';
  return pairOf(a, b);
};

export { isStrongId, pairOf, halvesOf, isPair, includes, otherOf, pairFor };
