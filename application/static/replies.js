import { byPosition } from './chat.js';

const THREAD_COLORS = 32;

const rootOf = (records, id, top = '') => {
  const visited = new Set([id]);
  let current = id;
  while (true) {
    const parent = records.get(current)?.replyTo;
    if (!parent || parent === top) return current;
    if (visited.has(parent)) return Array.from(visited).toSorted()[0];
    visited.add(parent);
    current = parent;
  }
};

const repliesOf = (replies, root) => {
  const thread = [];
  const visited = new Set([root]);
  const parents = [root];
  while (parents.length > 0) {
    const parent = parents.pop();
    for (const reply of replies.get(parent) ?? []) {
      if (visited.has(reply.id)) continue;
      visited.add(reply.id);
      thread.push(reply);
      parents.push(reply.id);
    }
  }
  return thread;
};

const threadOf = (replies, root) =>
  repliesOf(replies, root).toSorted(byPosition);

const threadSize = (replies, root) => repliesOf(replies, root).length;

const threadRootOf = (view, id, top = '') => {
  if (id === top) return '';
  const { records, replies } = view;
  const parent = records.get(id)?.replyTo;
  const hasParent = Boolean(parent) && parent !== top;
  return hasParent || replies.has(id) ? rootOf(records, id, top) : '';
};

const hashOf = (text) => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
};

const colorOf = (root) => hashOf(root) % THREAD_COLORS;

export { rootOf, threadOf, threadSize, threadRootOf, colorOf };
