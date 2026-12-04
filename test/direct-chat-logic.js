'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const STATIC = '../application/static/';
const CONVERSATION = 'c'.repeat(64);

const createApi = () => {
  const records = new Map();
  const calls = [];
  const state = { states: {} };
  const api = {
    calls,
    state,
    records,
    query: async ({ entity, targets, after }) => {
      if (targets !== undefined) {
        const items = targets.map((id) => ({
          id,
          value: records.get(id)?.value,
        }));
        return { items };
      }
      const all = [...records]
        .filter(([, item]) => item.entity === entity)
        .map(([id, item]) => ({ id, value: item.value }));
      const start = after === undefined ? 0 : Number(after);
      const items = all.slice(start, start + 2);
      const next = start + 2 < all.length ? String(start + 2) : null;
      return { items, next };
    },
    delivery: async ({ opIds }) => {
      const found = {};
      for (const opId of opIds) found[opId] = state.states[opId] ?? 'pending';
      return found;
    },
    read: async ({ opIds }) => {
      calls.push(['read', opIds.slice()]);
      return { count: opIds.length };
    },
  };
  return api;
};

const setup = async () => {
  const lib = await import(STATIC + 'direct-chat.js');
  const api = createApi();
  const direct = lib.createDirectChat({ api });
  const view = direct.open({ conversation: CONVERSATION, peer: 'p' });
  return { lib, api, direct, view };
};

test('the projection hydrates without sending a mutation', async () => {
  const { api, direct, view } = await setup();
  api.records.set('r1', {
    entity: 'message',
    value: { chat: CONVERSATION, author: 'peer', content: 'hi', op: 'opx' },
  });
  direct.handle({
    conversation: CONVERSATION,
    entities: ['message'],
    records: [{ entity: 'message', id: 'r1' }],
    origin: 'sync',
  });
  await view.busy;
  assert.equal(view.replica.get('r1').content, 'hi');
  assert.equal(view.replica.get('r1').op, undefined);
  assert.equal(api.calls.length, 0);
});

test('a remote vote can be withdrawn without being sent back', async () => {
  const { api, direct, view } = await setup();
  const id = 'vote-' + 'a'.repeat(64);
  const value = {
    chat: CONVERSATION,
    message: 'm1',
    author: 'p',
    label: 'Pizza',
    occurrence: 0,
    active: true,
  };
  api.records.set(id, { entity: 'vote', value });
  const event = {
    conversation: CONVERSATION,
    entities: ['vote'],
    records: [{ entity: 'vote', id }],
    origin: 'sync',
  };
  direct.handle(event);
  await view.busy;
  assert.equal(view.replica.get(id)?.active, true);

  value.active = false;
  direct.handle(event);
  await view.busy;
  assert.equal(view.replica.get(id)?.active, false);
  assert.equal(api.calls.length, 0);
});

test('delivery states and read marks are bounded once', async () => {
  const { api, direct, view } = await setup();
  api.records.set('m1', {
    entity: 'message',
    value: { chat: CONVERSATION, author: 'u', content: 'x', op: 'op1' },
  });
  await direct.load(view);
  assert.equal(direct.deliveryOf(CONVERSATION, 'm1'), 'pending');
  api.state.states.op1 = 'delivered';
  await direct.refresh(view);
  assert.equal(direct.deliveryOf(CONVERSATION, 'm1'), 'delivered');
  assert.equal(await direct.markRead(CONVERSATION, ['m1', 'zzz']), 1);
  assert.equal(await direct.markRead(CONVERSATION, ['m1']), 0);
  api.records.get('m1').value.op = 'edited-op';
  direct.handle({
    conversation: CONVERSATION,
    entities: ['message'],
    records: [{ entity: 'message', id: 'm1' }],
    origin: 'sync',
  });
  await view.busy;
  assert.equal(await direct.markRead(CONVERSATION, ['m1']), 1);
  assert.equal(await direct.markRead('nothing', ['m1']), 0);
});

test('existing records load on attach in pages', async () => {
  const lib = await import(STATIC + 'direct-chat.js');
  const api = createApi();
  for (let i = 0; i < 5; i++) {
    const value = {
      chat: CONVERSATION,
      author: 'p',
      content: `t${i}`,
      op: 'o',
    };
    api.records.set(`m${i}`, { entity: 'message', value });
  }
  const direct = lib.createDirectChat({ api });
  const view = direct.open({ conversation: CONVERSATION, peer: 'p' });
  await direct.load(view);
  assert.equal([...view.replica.keys('message')].length, 5);
  assert.equal(api.calls.length, 0);
});

test('removed records and retired projections cannot reappear', async () => {
  const { api, direct, view } = await setup();
  const id = 'r1';
  const value = { chat: CONVERSATION, author: 'p', content: 'held', op: 'op' };
  api.records.set(id, { entity: 'message', value });
  await direct.load(view);
  const event = {
    conversation: CONVERSATION,
    origin: 'protected',
    records: [{ entity: 'message', id }],
  };
  api.records.delete(id);
  direct.handle(event);
  await view.busy;
  assert.equal(view.replica.get(id), null);
  assert.equal(direct.deliveryOf(CONVERSATION, id), undefined);
  assert.equal(await direct.markRead(CONVERSATION, [id]), 0);

  const entered = Promise.withResolvers();
  const reply = Promise.withResolvers();
  api.query = () => {
    entered.resolve();
    return reply.promise;
  };
  direct.handle(event);
  await entered.promise;
  direct.close(view);
  const reopened = direct.open({ conversation: CONVERSATION, peer: 'p' });
  reply.resolve({ items: [{ id, value }] });
  await view.busy;
  assert.equal(view.replica.get(id), null);
  assert.equal(reopened.replica.get(id), null);
});
