'use strict';

const { randomUUID } = require('node:crypto');

const coded = (code) => {
  const error = new Error(code);
  error.code = code;
  return error;
};

const settle = async () => {
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => {
      setImmediate(r);
    });
  }
};

const until = async (check, limit = 3000) => {
  const end = Date.now() + limit;
  while (Date.now() < end) {
    if (await check()) return true;
    await new Promise((resolve) => {
      setTimeout(resolve, 5);
    });
  }
  return false;
};

const createTimers = (clock = { now: 1700000000000 }) => {
  const tasks = new Map();
  let counter = 0;
  const timers = {
    clock,
    tasks,
    delays: [],
    set: (task, delay) => {
      counter++;
      tasks.set(counter, task);
      timers.delays.push(delay);
      return counter;
    },
    clear: (id) => void tasks.delete(id),
    fire: async () => {
      const all = [...tasks.values()];
      tasks.clear();
      clock.now += 120000;
      for (const task of all) task();
      await settle();
    },
  };
  return timers;
};

const createOpStore = (lib, user, members = null) => {
  const listeners = new Map();
  const membershipListeners = new Map();
  const source = randomUUID();
  const store = {
    ops: [],
    keys: new Map(),
    envelopes: [],
    acks: new Map(),
    listeners,
    failAfter: null,
    dropReply: 0,
    lagging: 0,
    pushes: 0,
    horizon: 0,
    members,
  };

  const stateOf = async () => (await user.store.status()).state;

  const permsOf = async (device) => {
    const entry = (await stateOf()).devices.get(device.entry.deviceId);
    if (entry === undefined) throw coded('auth/revoked');
    return entry.perms;
  };

  const append = (text) => {
    const { header } = lib.operations.readOperation(text);
    const key = `${header.deviceId}/${header.opId}`;
    const known = store.keys.get(key);
    if (known !== undefined) {
      const status = known.text === text ? 'duplicate' : 'rejected';
      return { status, seq: known.seq };
    }
    const seq = store.ops.length + 1;
    store.ops.push({ seq, text });
    store.keys.set(key, { seq, text });
    return { status: 'stored', seq };
  };

  store.inject = (text) => append(text);

  const notify = (scope, source) => {
    for (const [id, handler] of listeners) {
      if (id !== source) handler({ scope, head: store.ops.length });
    }
  };

  store.transportFor = (device) => {
    const id = device.entry.deviceId;
    const transport = {
      online: true,
      shuffle: false,
      duplicate: false,
      available: () => transport.online,
      onHead: (handler) => {
        listeners.set(id, handler);
        return () => listeners.delete(id);
      },
      subscribe: async () => {
        if (!transport.online) throw coded('sync/offline');
        await permsOf(device);
        return {
          source,
          head: store.ops.length,
          envelopeHead: store.envelopes.length,
        };
      },
      push: async ({ scope, ops = [], envelopes = [] }) => {
        if (!transport.online) throw coded('sync/offline');
        const perms = await permsOf(device);
        if (!perms.includes('write-personal')) throw coded('auth/denied');
        store.pushes++;
        const results = [];
        for (const text of ops) {
          results.push(append(text));
          const isLimit = store.failAfter !== null;
          if (isLimit && store.ops.length >= store.failAfter) {
            throw coded('net/dropped');
          }
        }
        const sent = [];
        for (const text of envelopes) {
          if (store.lagging > 0) {
            store.lagging--;
            sent.push({ status: 'rejected', code: 'protected/recipient' });
            continue;
          }
          const known = store.envelopes.find((item) => item.text === text);
          if (known !== undefined) {
            sent.push({ status: 'duplicate', seq: known.seq });
            continue;
          }
          const seq = store.envelopes.length + 1;
          const recipient = JSON.parse(text).recipient;
          store.envelopes.push({ seq, text, recipient });
          sent.push({ status: 'stored', seq });
        }
        notify(scope, id);
        if (store.dropReply > 0) {
          store.dropReply--;
          throw coded('net/dropped');
        }
        return {
          ops: results,
          envelopes: sent,
          head: store.ops.length,
          envelopeHead: store.envelopes.length,
        };
      },
      pull: async ({ after = 0, limit = 64, envelopesAfter = 0, ack }) => {
        if (!transport.online) throw coded('sync/offline');
        const perms = await permsOf(device);
        const canRead = perms.includes('read-personal');
        if (!canRead && !perms.includes('store-ciphertext')) {
          throw coded('auth/denied');
        }
        if (canRead && Number.isInteger(ack)) store.acks.set(id, ack);
        let records = store.ops.filter((item) => item.seq > after);
        records = records.slice(0, limit);
        if (transport.duplicate) records = [...records, ...records];
        if (transport.shuffle) records = records.reverse();
        const mine = store.envelopes.filter(
          (item) => item.recipient === id && item.seq > envelopesAfter,
        );
        const acks = [...store.acks]
          .filter(([device]) => device !== id)
          .map(([deviceId, position]) => ({ deviceId, position }));
        return {
          records,
          envelopes: canRead ? mine.slice(0, limit) : [],
          head: store.ops.length,
          horizon: store.horizon,
          envelopeHead: store.envelopes.length,
          acks,
        };
      },
    };
    if (store.members !== null) {
      transport.history = async ({ after = 0, limit = 64 } = {}) => {
        if (!transport.online) throw coded('sync/offline');
        await permsOf(device);
        const { head } = await store.members.status();
        const all = await store.members.historyTo(head);
        return {
          head,
          total: all.length,
          events: all.slice(after, after + limit),
        };
      };
      transport.announce = async ({ events }) => {
        if (!transport.online) throw coded('sync/offline');
        await permsOf(device);
        const result = await store.members.submitChain(events);
        const learned = result.results.filter((i) => i.status !== 'duplicate');
        if (learned.length > 0) {
          for (const [other, handler] of membershipListeners) {
            if (other !== id) handler({ head: result.head });
          }
        }
        return {
          head: result.head,
          learned: learned.length,
          conflict: result.conflict !== null,
        };
      };
      transport.onMembership = (handler) => {
        membershipListeners.set(id, handler);
        return () => membershipListeners.delete(id);
      };
    }
    return transport;
  };

  return store;
};

const boot = async (device) => {
  device.running = device.service({
    transport: device.transport,
    timers: device.timers,
    now: () => device.timers.clock.now,
  });
  await device.running.start();
  await settle();
  return device.running;
};

module.exports = {
  coded,
  settle,
  until,
  boot,
  createTimers,
  createOpStore,
};
