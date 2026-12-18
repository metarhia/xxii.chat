import { fail } from './canonical.js';
import { isShown } from './chat-entry.js';
import { boundedTime, later } from './chat-states.js';
import { queryPage } from './query-pages.js';
import { productId, productRecord } from './storage-schema.js';
import { storageProducts } from './storage-products.js';

const ORDER = 'chat-order';
const CHANGE = 'chat-change';
const ERASE = 64;
const DIGITS = 16;
const REVERSE = 'z'.charCodeAt(0) + '-'.charCodeAt(0);

const rowOf = ({ seq, opId, body, period }) => {
  const timestamp = boundedTime(body?.timestamp ?? period, period);
  const oldest = String(timestamp).padStart(DIGITS, '0') + opId;
  let newest = '';
  for (const char of oldest) {
    newest += String.fromCharCode(REVERSE - char.charCodeAt(0));
  }
  return { opId, seq, oldest, newest };
};

const byTime = (a, b) => (a.oldest < b.oldest ? -1 : 1);

const createChatOrder = (storage, replica) => {
  const products = storageProducts(storage);
  const scopeOf = (chat) => `local:${ORDER}:${replica}:${chat}`;

  const put = (chat, item, mentions = false, replies = false) => {
    const mention = mentions ? item.seq : 0;
    const reply = replies ? item.seq : 0;
    const parent = replies === null ? item.body.replyTo : '';
    const row = { ...rowOf(item), mention, reply, parent };
    return products.set(ORDER, scopeOf(chat), item.opId, row);
  };

  const resolveReplies = async (chat, parent) => {
    const scope = scopeOf(chat);
    const query = { entity: ORDER, scope, sort: 'parent', where: { parent } };
    const page = await queryPage(storage, { ...query, limit: 64 }, {});
    for (const item of page.items) {
      const row = productRecord(item).data;
      const found = { ...row, reply: row.seq, parent: '' };
      await products.set(ORDER, scope, row.opId, found);
    }
    return page.total > page.items.length;
  };

  const drop = async (chat, opId) => {
    const scope = scopeOf(chat);
    const id = productId(ORDER, scope, opId);
    await storage.delete(id, { entity: ORDER, scope });
  };

  const change = (chat, { type, target, seq }) => {
    if (!['edit', 'end', 'react', 'vote'].includes(type)) return null;
    const data = { change: `${target}:${seq}`, seq };
    return products.set(CHANGE, scopeOf(chat), String(seq), data);
  };

  const eraseChanges = async (chat, target, erase) => {
    const scope = scopeOf(chat);
    const change = { gt: `${target}:`, lt: `${target}:~` };
    const query = { entity: CHANGE, scope, where: { change }, sort: 'change' };
    const page = await queryPage(storage, { ...query, limit: ERASE }, {});
    for (const item of page.items) {
      await erase(item.data.seq);
      await storage.delete(item.id, { entity: CHANGE, scope });
    }
    return page.items.length < ERASE;
  };

  const unread = async (chat, seq) => {
    const scope = scopeOf(chat);
    const count = async (sort) => {
      const where = { [sort]: { gt: seq } };
      const query = { entity: ORDER, scope, sort, where, limit: 1 };
      return (await queryPage(storage, query, {})).total;
    };
    return { mentions: await count('mention'), replies: await count('reply') };
  };

  const profile = async (chat, userId, choice) => {
    const scope = scopeOf(chat);
    const entity = 'chat-author';
    const known = (await products.read(userId, { entity, scope }))?.data;
    if (!choice || !later(choice, known)) return known;
    const { seq, opId, seen } = choice;
    await products.set(entity, scope, userId, { seq, opId, seen });
    return choice;
  };

  const get = async (chat, opId) => {
    const options = { entity: ORDER, scope: scopeOf(chat) };
    return (await products.read(opId, options))?.data ?? null;
  };

  const page = async (chat, args, pending = []) => {
    const { before, after, around, limit } = args;
    const scope = scopeOf(chat);
    const waiting = pending.filter((item) => isShown(item.type)).map(rowOf);
    const id = around ?? before ?? after;
    const stored = id ? await get(chat, id) : null;
    const anchor = stored ?? waiting.find((row) => row.opId === id);
    if (id && !anchor) fail('chat/unknown');

    const read = async (sort, count) => {
      const where = anchor ? { [sort]: { gt: anchor[sort] } } : {};
      const query = { entity: ORDER, scope, sort, where, limit: count + 1 };
      const result = await queryPage(storage, query, {});
      const rows = result.items.map((item) => productRecord(item).data);
      const known = new Set(rows.map((row) => row.opId));
      for (const row of waiting) {
        if (anchor && row[sort] <= anchor[sort]) continue;
        if (!known.has(row.opId)) rows.push(row);
      }
      rows.sort(byTime);
      const more = rows.length > count;
      const first = sort === 'oldest' ? 0 : Math.max(0, rows.length - count);
      return { rows: rows.slice(first, first + count), more };
    };

    if (around) {
      const left = await read('newest', Math.floor(limit / 2));
      const right = await read('oldest', limit - left.rows.length - 1);
      const rows = left.rows.concat(anchor, right.rows);
      return { rows, more: { before: left.more, after: right.more } };
    }
    const forward = after !== undefined;
    const found = await read(forward ? 'oldest' : 'newest', limit);
    const more = {
      before: forward || found.more,
      after: forward ? found.more : before !== undefined,
    };
    return { rows: found.rows, more };
  };

  return {
    put,
    get,
    page,
    scopeOf,
    resolveReplies,
    unread,
    profile,
    change,
    eraseChanges,
    drop,
  };
};

export { createChatOrder };
