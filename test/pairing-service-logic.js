'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createLocks } = require('./fakes.js');
const { productStorage, installation } = require('./fixtures/storage.js');
const { recordFaults } = require('./fixtures/multi-device/storage.js');
const build = require('./fixtures/multi-device/pairing-build.js');

const STATIC = '../application/static/';
const ORIGIN = 'https://chat.example';

const load = async () => ({
  identity: await import(`${STATIC}identity.js`),
  service: await import(`${STATIC}pairing-service.js`),
  storage: await import(`${STATIC}account-storage.js`),
  writer: await import(`${STATIC}account-writer.js`),
  list: await import(`${STATIC}account-list.js`),
  cache: await import(`${STATIC}account-cache.js`),
  invite: await import(`${STATIC}pairing-invitation.js`),
});

const supported = async () => ({ supported: true, suite: 'x', missing: [] });

const until = async (check, label = '') => {
  const end = Date.now() + 20000;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((resolve) => {
      setTimeout(resolve, 5);
    });
  }
  const dump = JSON.stringify(check.dump?.() ?? '');
  throw new Error(`timeout ${label} ${dump}`);
};

const coded = (code) => {
  const error = new Error(code);
  error.code = code;
  return error;
};

const nodeOf = (lib) => {
  const lists = new Map();
  const found = (userId, texts) => {
    if (lists.has(userId)) return;
    lists.set(userId, { texts: texts.slice(), periods: texts.map(() => 1) });
  };
  const reader = (userId) => async (after) => {
    const { texts, periods } = lists.get(userId);
    const events = texts.map((text, i) => {
      const period = periods[i];
      return { seq: i + 1, period, text };
    });
    const head = await lib.list.eventIdOf(texts.at(-1));
    const record = { seq: texts.length, head };
    return { record, events: events.slice(after) };
  };
  const append = async (userId, given) => {
    const { texts, periods } = lists.get(userId);
    const state = await lib.list.replay(texts, periods);
    await lib.list.replay(given, [], state);
    for (const text of given) {
      texts.push(text);
      periods.push(periods.at(-1) + 1);
    }
    return { head: await lib.list.eventIdOf(texts.at(-1)) };
  };
  const isListed = async (userId, deviceId) => {
    const { texts, periods } = lists.get(userId);
    const state = await lib.list.replay(texts, periods);
    const device = lib.list.deviceOf(state, deviceId);
    return device !== null && device.removed === 0;
  };
  return { found, reader, append, isListed };
};

const createHub = (lib) => {
  const sessions = new Map();
  const codes = new Map();
  const installs = new Map();
  const node = nodeOf(lib);
  const hub = { sessions, installs, node, creates: 0, cut: false, meshed: [] };
  const emit = (target, name, data) =>
    setImmediate(() => target.handlers.get(name)?.(data));

  hub.endpoint = () => {
    const me = { handlers: new Map() };
    me.relay = {
      on: (name, handler) => me.handlers.set(name, handler),
      create: async ({ id, method, ttl, withCode }) => {
        hub.creates++;
        if (sessions.has(id)) throw coded('pairing/exists');
        const isCode = method === 'code' || withCode;
        const code = isCode ? `${Math.random()}`.slice(2, 10) : null;
        const sent = { creator: 0, joiner: 0 };
        sessions.set(id, { id, creator: me, joiner: null, sent, code, method });
        if (code) codes.set(code, id);
        return { id, method, code, ttl };
      },
      join: async ({ id, code }) => {
        const found = code ? codes.get(code) : id;
        const session = sessions.get(found);
        if (!session || session.joiner || session.committed) {
          throw coded('pairing/unavailable');
        }
        session.joiner = me;
        const method = code ? 'code' : session.method;
        emit(session.creator, 'joined', { id: found, method });
        return { id: found, method, ttl: 1 };
      },
      exchange: async ({ id, seq, text }) => {
        if (hub.cut) throw new Error('offline');
        const session = sessions.get(id);
        const role = session.creator === me ? 'creator' : 'joiner';
        if (seq !== session.sent[role] + 1) throw coded('pairing/sequence');
        session.sent[role] = seq;
        const peer = role === 'creator' ? session.joiner : session.creator;
        if (!peer) throw coded('pairing/no-peer');
        emit(peer, 'message', { id, seq, text });
        return { seq };
      },
      confirm: async ({ id }) => {
        const session = sessions.get(id);
        session.committed = true;
        codes.delete(session.code);
      },
      cancel: async ({ id }) => {
        const session = sessions.get(id);
        if (!session) return;
        sessions.delete(id);
        for (const side of [session.creator, session.joiner]) {
          if (side && side !== me) emit(side, 'closed', { id, reason: 'x' });
        }
      },
    };
    return me;
  };

  hub.mesh = (from, message) => {
    const target = installs.get(message.device);
    hub.meshed.push({ from: from.deviceId, ...message });
    if (!target) return;
    const { kind, id, text } = message;
    const args = { from: from.deviceId, kind, id, text };
    setImmediate(() => target.service.api.inbound(args).catch(() => {}));
  };
  return hub;
};

const install = async (lib, hub, name, shared = {}) => {
  const idStore = await (shared.idStore ?? productStorage());
  const locks = shared.locks ?? createLocks();
  const { createPairingJournal } = await import(`${STATIC}pairing-journal.js`);
  const journal = shared.journal ?? createPairingJournal(idStore);
  const faults =
    shared.faults ??
    recordFaults(
      idStore,
      (method, args) =>
        method === 'set' && args[2]?.entity === 'pairing-journal',
    );
  const createAccount = lib.storage.createAccountSource({
    storage: idStore,
    locks,
  });
  const identity = lib.identity.createIdentityService({
    name,
    check: supported,
    createEnv: () => ({ storage: idStore, locks, persist: async () => true }),
    createAccount,
  });
  const userOf = async () => (await identity.api.identity()).userId;
  const pull = async () => {
    const read = hub.node.reader(await userOf());
    await identity.useAccount((store) => store.pull(read));
  };
  const append = async (texts) => {
    try {
      return await hub.node.append(await userOf(), texts);
    } finally {
      await pull();
    }
  };
  const writer = lib.writer.createAccountWriter({ identity, append });
  const point = hub.endpoint();
  const inst = { name, identity, writer, faults, journal, idStore, locks };
  inst.rowsOf = async (userId) =>
    (await createAccount(userId).backend.load()).map(({ text }) => text);
  inst.shared = { idStore, locks, journal, faults };
  inst.enrolled = [];
  inst.admitted = [];
  inst.relay = { ...point.relay };
  const readList = async (userId) => {
    const own = await userOf();
    const isListed = await hub.node.isListed(userId, inst.deviceId);
    if (userId !== own && !isListed) throw coded('account/missing');
    const page = hub.node.reader(userId);
    const texts = [];
    const periods = [];
    const onEvent = async ({ period, text }) => {
      texts.push(text);
      periods.push(period);
    };
    const read = (id, after) => page(after);
    const { state } = await lib.cache.follow(read, userId, null, { onEvent });
    return { texts, periods, state };
  };
  inst.service = lib.service.createPairingService({
    identity,
    writer,
    readList,
    relay: inst.relay,
    journal,
    origin: ORIGIN,
    onEnrolled: async (result) => inst.enrolled.push(result),
    onAdmitted: async (result) => inst.admitted.push(result),
    send: (message) => hub.mesh(inst, message),
  });
  const found = await identity.api.identity();
  inst.deviceId = found.deviceId;
  inst.userId = found.userId;
  hub.node.found(found.userId, await inst.rowsOf(found.userId));
  hub.installs.set(inst.deviceId, inst);
  return inst;
};

const admitDirect = async (inst) => {
  const lib = await build.load();
  const extra = await build.deviceOf(lib, 'extra', 'Extra');
  const pop = await lib.list.signPop({
    userId: inst.userId,
    action: 'add',
    device: extra.descriptor,
    signPrivate: extra.keys.signPrivate,
  });
  await inst.writer.add({ device: extra.descriptor, pop });
  return extra.deviceId;
};

const flowOf = (inst) => inst.service.view().flow;
const ready = (inst) => async () => flowOf(inst)?.status === 'ready';

const reviewed = async (a, b) => {
  const live = () => {
    const x = flowOf(a);
    const y = flowOf(b);
    return x?.rev >= 1 && y?.rev >= 1 && x.sas && y.sas;
  };
  await until(live, 'reviewed');
};

const confirmBoth = async (a, b) => {
  await reviewed(a, b);
  const sasA = flowOf(a).sas;
  const sasB = flowOf(b).sas;
  assert.equal(sasA, sasB);
  const entryB = { rev: flowOf(b).rev, sas: sasA };
  await b.service.api.approve(entryB);
  await a.service.api.approve({ rev: flowOf(a).rev, sas: sasB });
};

const pairByQr = async (a, b, policy = 'replace') => {
  await a.service.api.invite({ method: 'qr' });
  const { material } = flowOf(a);
  await b.service.api.join({ text: material.qr, policy });
  await confirmBoth(a, b);
  const dump = () =>
    [flowOf(a), flowOf(b)].map((f) => f && [f.status, f.error, f.notice]);
  const wait = ready(b);
  wait.dump = dump;
  await until(wait, 'joiner ready');
  await until(ready(a), 'admin ready');
  return material;
};

const devicesOf = async (inst) =>
  (await inst.identity.api.membership()).devices.map((d) => d.deviceId);

test('a QR invitation links a second device and enrolls it', async () => {
  const lib = await load();
  const hub = createHub(lib);
  const a = await install(lib, hub, 'Laptop');
  const b = await install(lib, hub, 'Phone');
  const before = await b.rowsOf(b.userId);
  const material = await pairByQr(a, b, 'replace');
  assert.equal(flowOf(a).policy, 'replace');
  assert.equal((await b.identity.api.identity()).userId, a.userId);
  assert.equal((await b.identity.api.identity()).deviceId, b.deviceId);
  const list = await devicesOf(b);
  assert.deepEqual([...list].sort(), [a.deviceId, b.deviceId].sort());
  assert.deepEqual((await devicesOf(a)).sort(), list.sort());
  assert.deepEqual(b.enrolled, [{ userId: a.userId }]);
  assert.deepEqual(a.admitted, [{ deviceId: b.deviceId }]);
  assert.deepEqual(b.admitted, []);
  const enrolled = (await b.identity.api.identity()).enrolled;
  assert.equal(enrolled.from, b.userId);
  assert.equal(enrolled.policy, 'replace');
  assert.deepEqual(await b.rowsOf(b.userId), before);
  const record = (await installation(b.idStore)).data.enrollment;
  assert.equal(record.policy, 'replace');
  assert.equal(record.from, b.userId);
  const secret = material.qr.slice('xxii1:'.length);
  const saved = [];
  for (const local of [a, b]) {
    const entries = await local.journal.entries();
    assert.deepEqual(
      entries.map((item) => item.kind),
      local === a ? [] : ['join'],
    );
    for (const { kind, id } of entries) {
      saved.push(await local.journal.get(kind, id));
    }
    saved.push((await installation(local.idStore)).data);
  }
  const evidence = JSON.stringify(saved);
  assert.ok(!evidence.includes(secret.slice(20, 60)));
  assert.ok(!evidence.includes('xxii1:'));
  assert.ok(!evidence.includes('#pair='));
});

test('a stopped pairing service clears its expiry timer', async (t) => {
  const lib = await load();
  const a = await install(lib, createHub(lib), 'Laptop');
  const { setInterval: start, clearInterval: clear } = globalThis;
  const timers = new Set();
  globalThis.setInterval = (...args) => {
    const timer = start(...args);
    timers.add(timer);
    return timer;
  };
  globalThis.clearInterval = (timer) => {
    timers.delete(timer);
    clear(timer);
  };
  t.after(() => {
    globalThis.setInterval = start;
    globalThis.clearInterval = clear;
    for (const timer of timers) clear(timer);
  });
  await a.service.api.invite({ method: 'qr' });
  assert.equal(timers.size, 1);
  a.service.stop();
  assert.equal(timers.size, 0);
});

test('a restarted joiner keeps the new user and the old data', async () => {
  const lib = await load();
  const hub = createHub(lib);
  const a = await install(lib, hub, 'Laptop');
  const b = await install(lib, hub, 'Phone');
  await pairByQr(a, b);
  const again = await install(lib, hub, 'Phone', b.shared);
  const found = await again.identity.api.identity();
  assert.equal(found.userId, a.userId);
  assert.equal(found.enrolled.from, b.userId);
  const view = await again.identity.api.membership();
  assert.equal(view.devices.length, 2);
  await again.service.recover();
  assert.equal((await again.rowsOf(b.userId)).length, 1);
});

test('a numeric code needs the typed verification string', async () => {
  const lib = await load();
  const hub = createHub(lib);
  const a = await install(lib, hub, 'Laptop');
  const b = await install(lib, hub, 'Phone');
  await a.service.api.invite({ method: 'code' });
  const { code } = flowOf(a).material;
  assert.match(code, /^\d{4} \d{4}$/);
  await b.service.api.join({ code, policy: 'replace' });
  await reviewed(a, b);
  assert.equal(flowOf(b).needs, 'sas');
  const wrong = await b.service.api.approve({
    rev: flowOf(b).rev,
    sas: '0000',
  });
  assert.ok(
    wrong.flow.status === 'failed' || wrong.flow.error === 'pairing/sas',
  );
  await until(() => flowOf(a).status === 'cancelled', 'admin sees abort');
  assert.deepEqual(await devicesOf(a), [a.deviceId]);
  assert.equal((await b.identity.api.identity()).userId, b.userId);
  await a.service.api.dismiss();
  await b.service.api.dismiss();
  await a.service.api.invite({ method: 'code' });
  const second = flowOf(a).material.code;
  await b.service.api.join({ code: second, policy: 'replace' });
  await confirmBoth(a, b);
  await until(ready(b), 'second try');
  assert.equal((await b.identity.api.identity()).userId, a.userId);
});

test('a third device joins through a non-admin forwarder', async () => {
  const lib = await load();
  const hub = createHub(lib);
  const a = await install(lib, hub, 'Laptop');
  const b = await install(lib, hub, 'Phone');
  const c = await install(lib, hub, 'Tablet');
  await pairByQr(a, b);
  await a.service.api.dismiss();
  await b.service.api.dismiss();
  const refusal = b.service.api.invite({ method: 'code' });
  await assert.rejects(refusal, { message: 'pairing/admin-unreachable' });
  const line = { deviceId: a.deviceId, name: 'Laptop', userId: a.userId };
  await b.service.api.peers({ devices: [line] });
  await b.service.api.invite({ method: 'link', withCode: true });
  const {
    id,
    material: { code, link },
  } = flowOf(b);
  assert.ok(code && link);
  await c.service.api.join({ code, policy: 'replace' });
  await assert.rejects(hub.endpoint().relay.join({ id }), {
    message: 'pairing/unavailable',
  });
  await until(() => flowOf(a)?.status === 'authenticated', 'admin session');
  assert.equal(flowOf(b).status, 'forwarded');
  await confirmBoth(a, c);
  await until(ready(c), 'third device ready');
  assert.equal((await c.identity.api.identity()).userId, a.userId);
  assert.equal((await devicesOf(a)).length, 3);
  assert.ok(hub.meshed.some((m) => m.kind === 'request'));
  const fakeSession = { from: c.deviceId, kind: 'request', id: 'x'.repeat(21) };
  await assert.rejects(a.service.api.inbound({ ...fakeSession, text: '{}' }));
});

test('a device in a multi-device group cannot join another', async () => {
  const lib = await load();
  const hub = createHub(lib);
  const a = await install(lib, hub, 'Laptop');
  const b = await install(lib, hub, 'Phone');
  const d = await install(lib, hub, 'Other');
  await pairByQr(a, b);
  await d.service.api.invite({ method: 'qr' });
  const { qr } = flowOf(d).material;
  const attempt = b.service.api.join({ text: qr, policy: 'replace' });
  await assert.rejects(attempt, { message: 'pairing/multi-device' });
  await assert.rejects(b.service.api.join({ text: qr }), {
    message: 'pairing/policy',
  });
});

test('only the sole admin admits and mesh invites are code based', async () => {
  const lib = await load();
  const hub = createHub(lib);
  const a = await install(lib, hub, 'Laptop');
  const b = await install(lib, hub, 'Phone');
  await pairByQr(a, b);
  await a.service.api.dismiss();
  await b.service.api.dismiss();
  const line = { deviceId: a.deviceId, name: 'Laptop', userId: a.userId };
  await b.service.api.peers({ devices: [line] });
  await assert.rejects(
    b.service.api.invite({
      method: 'code',
      transport: 'mesh',
      device: a.deviceId,
    }),
    { message: 'pairing/mesh' },
  );
  await assert.rejects(a.service.api.invite({ method: 'bogus' }), {
    message: 'pairing/method',
  });
});

const cutAfterAdd = async (hub, a, b) => {
  await a.service.api.invite({ method: 'code' });
  const { id } = flowOf(a);
  const { code } = flowOf(a).material;
  await b.service.api.join({ code, policy: 'replace' });
  const { confirm } = a.relay;
  a.relay.confirm = async (args) => {
    hub.cut = true;
    return confirm(args);
  };
  await confirmBoth(a, b);
  await until(() => flowOf(a)?.notice === 'pairing/send-failed', 'send cut');
  hub.cut = false;
  assert.equal((await devicesOf(a)).length, 2);
  assert.equal(flowOf(b).status, 'confirmed');
  assert.equal((await b.identity.api.identity()).userId, b.userId);
  return id;
};

test('a joiner that missed the admission finds it on the node', async () => {
  const lib = await load();
  const hub = createHub(lib);
  const a = await install(lib, hub, 'Laptop');
  const b = await install(lib, hub, 'Phone');
  const id = await cutAfterAdd(hub, a, b);
  await b.service.tick(Date.now() + 10 * 60 * 1000);
  await until(ready(b), 'joiner found itself');
  assert.equal((await b.identity.api.identity()).userId, a.userId);
  assert.deepEqual(b.enrolled, [{ userId: a.userId }]);
  assert.equal((await b.journal.get('join', id)).state, 'done');
  assert.equal((await devicesOf(b)).length, 2);
});

test('a restarted joiner finishes its admission from the node', async () => {
  const lib = await load();
  const hub = createHub(lib);
  const a = await install(lib, hub, 'Laptop');
  const b = await install(lib, hub, 'Phone');
  const id = await cutAfterAdd(hub, a, b);
  const approved = await b.journal.get('join', id);
  assert.equal(approved.state, 'approved');
  assert.equal(approved.admin, a.deviceId);
  assert.equal(approved.kind, 'full');
  const b2 = await install(lib, hub, 'Phone', b.shared);
  await b2.service.recover();
  assert.equal((await b2.identity.api.identity()).userId, a.userId);
  assert.deepEqual(b2.enrolled, [{ userId: a.userId }]);
  assert.equal((await b2.journal.get('join', id)).state, 'done');
});

test('an approval that was never admitted waits for the node', async () => {
  const lib = await load();
  const hub = createHub(lib);
  const a = await install(lib, hub, 'Laptop');
  const b = await install(lib, hub, 'Phone');
  await a.service.api.invite({ method: 'qr' });
  const { id } = flowOf(a);
  await b.service.api.join({ text: flowOf(a).material.qr, policy: 'replace' });
  await reviewed(a, b);
  b.faults.arm(0);
  const lost = b.service.api.approve({
    rev: flowOf(b).rev,
    sas: flowOf(b).sas,
  });
  await assert.rejects(lost, { message: 'crash' });
  b.faults.disarm();
  assert.equal(await b.journal.get('join', id), null);
  await b.service.api.approve({ rev: flowOf(b).rev, sas: flowOf(b).sas });
  assert.equal((await b.journal.get('join', id)).state, 'approved');
  const b2 = await install(lib, hub, 'Phone', b.shared);
  await b2.service.recover();
  assert.equal((await b2.identity.api.identity()).userId, b.userId);
  assert.equal((await b2.journal.get('join', id)).state, 'approved');
  assert.deepEqual(await devicesOf(a), [a.deviceId]);
});

test('an admission after another add lands on the new head', async () => {
  const lib = await load();
  const hub = createHub(lib);
  const a = await install(lib, hub, 'Laptop');
  const b = await install(lib, hub, 'Phone');
  await a.service.api.invite({ method: 'qr' });
  await b.service.api.join({ text: flowOf(a).material.qr, policy: 'replace' });
  await reviewed(a, b);
  const extra = await admitDirect(a);
  await confirmBoth(a, b);
  await until(ready(b), 'joiner ready');
  const all = [a.deviceId, b.deviceId, extra].sort();
  assert.deepEqual((await devicesOf(a)).sort(), all);
  assert.deepEqual((await devicesOf(b)).sort(), all);
  assert.equal((await b.identity.api.identity()).userId, a.userId);
});

test('a numeric invitation can travel over a mesh link', async () => {
  const lib = await load();
  const hub = createHub(lib);
  const a = await install(lib, hub, 'Laptop');
  const b = await install(lib, hub, 'Phone');
  const line = { deviceId: b.deviceId, name: 'Phone', userId: b.userId };
  await a.service.api.peers({ devices: [line] });
  const before = hub.creates;
  await a.service.api.invite({
    method: 'code',
    transport: 'mesh',
    device: b.deviceId,
  });
  assert.equal(flowOf(a).transport, 'mesh');
  assert.equal(flowOf(a).material.code, null);
  await until(() => b.service.view().incoming !== null, 'offer');
  const offer = b.service.view().incoming;
  assert.equal(offer.from, a.deviceId);
  await b.service.api.acceptOffer({ policy: 'replace' });
  await confirmBoth(a, b);
  await until(ready(b), 'mesh joined');
  assert.equal(hub.creates, before);
  assert.equal((await b.identity.api.identity()).userId, a.userId);
  const unknown = { from: a.deviceId, kind: 'offer', id: offer.id };
  await assert.rejects(b.service.api.inbound({ ...unknown, text: '{"v":1}' }), {
    message: 'pairing/offer',
  });
});

test('an expired invitation closes the flow and the rendezvous', async () => {
  const lib = await load();
  const hub = createHub(lib);
  const a = await install(lib, hub, 'Laptop');
  await a.service.api.invite({ method: 'link' });
  const { id, material } = flowOf(a);
  assert.ok(material.link.startsWith(`${ORIGIN}/#pair=`));
  assert.ok(hub.sessions.has(id));
  await a.service.tick(Date.now() + 10 * 60 * 1000);
  assert.equal(flowOf(a).status, 'expired');
  assert.ok(!hub.sessions.has(id));
  const again = await a.service.api.cancel();
  assert.equal(again.flow.status, 'expired');
  await a.service.api.dismiss();
  assert.equal(a.service.view().flow, null);
});

test('a link of another deployment is refused', async () => {
  const lib = await load();
  const hub = createHub(lib);
  const a = await install(lib, hub, 'Laptop');
  const b = await install(lib, hub, 'Phone');
  await a.service.api.invite({ method: 'link' });
  const { link } = flowOf(a).material;
  const other = link.replace(ORIGIN, 'https://other.example');
  await assert.rejects(b.service.api.join({ text: other, policy: 'replace' }), {
    code: 'invite/origin',
  });
  const parsed = lib.invite.parseInvitationLink(link, {});
  assert.equal(parsed.origin, ORIGIN);
  const fragment = link.slice(link.indexOf('#'));
  await b.service.api.join({ text: fragment, policy: 'replace' });
  assert.equal(flowOf(b).origin, ORIGIN);
  assert.equal(hub.sessions.size, 1);
});

test('a corrupt enrollment record fails closed', async () => {
  const lib = await load();
  const hub = createHub(lib);
  const a = await install(lib, hub, 'Laptop');
  const b = await install(lib, hub, 'Phone');
  await pairByQr(a, b);
  const row = await installation(b.idStore);
  await b.idStore.update(row.id, {
    enrollment: { ...row.data.enrollment, userId: 'invalid' },
  });
  const again = lib.identity.createIdentityService({
    check: supported,
    createEnv: () => ({ storage: b.idStore, locks: b.locks }),
  });
  const state = await again.api.ready();
  assert.equal(state.state, 'corrupt');
});

test('an identity reset keeps the enrolled data and old user', async () => {
  const lib = await load();
  const hub = createHub(lib);
  const a = await install(lib, hub, 'Laptop');
  const b = await install(lib, hub, 'Phone');
  await pairByQr(a, b);
  await b.identity.api.reset({ confirm: 'reset-identity' });
  const fresh = await b.identity.api.identity();
  assert.equal(fresh.enrolled, null);
  assert.notEqual(fresh.userId, a.userId);
  assert.notEqual(fresh.userId, b.userId);
  assert.equal((await installation(b.idStore)).data.enrollment, null);
  assert.equal((await b.rowsOf(a.userId)).length, 2);
  assert.equal((await b.rowsOf(b.userId)).length, 1);
});
