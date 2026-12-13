'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const build = require('./fixtures/multi-device/membership-build.js');
const { identityEnvironment } = require('./fixtures/storage.js');
const { RtcMockPeer } = require('./fixtures/rtc-mock.js');
const { codeOf, codeOfSync } = require('./fakes.js');

const STATIC = '../application/static/';
const BINDING = 'dtls|sha-256 AA:AA|sha-256 BB:BB';
const PRINT = `sha-256:${'a'.repeat(64)}`;

globalThis.RTCPeerConnection = RtcMockPeer;
globalThis.document ??= { hidden: false };
Object.defineProperty(navigator, 'locks', { value: undefined });

const load = async () => {
  const lib = await build.addStore(await build.load());
  lib.auth = await import(`${STATIC}auth.js`);
  lib.cache = await import(`${STATIC}membership-cache.js`);
  lib.session = await import(`${STATIC}peer-session.js`);
  lib.service = await import(`${STATIC}identity.js`);
  lib.metacom = await import(`${STATIC}metacom.js`);
  lib.mesh = await import(`${STATIC}mesh.js`);
  lib.util = await import(`${STATIC}metautil.js`);
  return lib;
};

const randomHex = () => crypto.randomBytes(32).toString('hex');

const tick = (ms = 5) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const gate = () => {
  const held = {};
  held.promise = new Promise((resolve) => {
    held.release = resolve;
  });
  return held;
};

const until = async (check, ms = 5000) => {
  const end = Date.now() + ms;
  let done = await check();
  while (!done) {
    if (Date.now() > end) throw new Error('until/timeout');
    await tick();
    done = await check();
  }
};

const storeOf = async (lib, genesis) => {
  const backend = lib.store.createMemoryBackend();
  await lib.store.initStore({ backend, genesis });
  return lib.store.openStore({ backend });
};

const single = async (lib, label) => {
  const device = await build.deviceOf(lib, label, label);
  const recovery = await build.recoveryOf(lib, `${label}-recovery`);
  const genesis = await lib.records.createGenesis({
    device: device.body,
    signPrivate: device.keys.signPrivate,
    recovery: lib.keys.registrationOf(recovery.keys),
    created: build.created,
    nonce: (await build.seedOf(lib, `${label}-nonce`)).slice(0, 16),
  });
  const store = await storeOf(lib, genesis.text);
  return { device, genesis: genesis.text, store, userId: genesis.userId };
};

const keyOf = (lib, record) =>
  crypto.subtle.importKey(
    'raw',
    lib.canonical.unb64u(record.sign),
    'Ed25519',
    true,
    ['verify'],
  );

const credentialOf = (lib, who, store = who.store) =>
  lib.session.createCredential({
    store,
    deviceId: who.device.deviceId,
    descriptor: who.device.record,
    genesis: who.genesis,
  });

const peerOf = async (lib, who, audience, extra = {}) => ({
  key: await keyOf(lib, who.device.record),
  fingerprint: PRINT,
  algorithm: 'Ed25519',
  credential: await credentialOf(lib, who),
  audience: `rtc:${audience}`,
  binding: BINDING,
  role: 'initiator',
  ...extra,
});

const verifierOf = (lib, me, remote, options = {}) => {
  const reports = [];
  const verifier = lib.session.createPeerVerifier({
    deviceId: me,
    remote,
    role: 'responder',
    cache: lib.cache.createMembershipCache(),
    expected: () => ({ deviceId: remote }),
    report: (error) => reports.push(error.code ?? error.message),
    ...options,
  });
  const judge = async (peer) => {
    const accepted = await verifier.verify(peer);
    return accepted ? 'accepted' : reports.at(-1);
  };
  return { verifier, reports, judge };
};

const endpointOf = (fingerprint = PRINT, extra = {}) => ({
  state: 'established',
  id: 'S'.repeat(22),
  peer: { fingerprint, verified: true },
  ...extra,
});

const pairOf = async (lib) => {
  const ada = await single(lib, 'peer-ada');
  const bob = await single(lib, 'peer-bob');
  const ctx = verifierOf(lib, bob.device.deviceId, ada.device.deviceId);
  return { ada, bob, ...ctx };
};

test('a verified peer becomes a principal of its session once', async () => {
  const lib = await load();
  const { ada, bob, verifier, judge } = await pairOf(lib);
  assert.equal(
    await judge(await peerOf(lib, ada, bob.device.deviceId)),
    'accepted',
  );
  assert.equal(verifier.take(endpointOf(PRINT, { state: 'handshake' })), null);
  await judge(await peerOf(lib, ada, bob.device.deviceId));
  assert.equal(verifier.take(endpointOf(`sha-256:${'b'.repeat(64)}`)), null);
  await judge(await peerOf(lib, ada, bob.device.deviceId));
  const unverified = { peer: { fingerprint: PRINT, verified: false } };
  assert.equal(verifier.take(endpointOf(PRINT, unverified)), null);
  await judge(await peerOf(lib, ada, bob.device.deviceId));
  assert.equal(verifier.take(endpointOf(PRINT, { id: '' })), null);
  await judge(await peerOf(lib, ada, bob.device.deviceId));
  const principal = verifier.take(endpointOf());
  assert.equal(principal.deviceId, ada.device.deviceId);
  assert.equal(principal.userId, ada.userId);
  assert.equal(principal.role, 'peer');
  assert.equal(principal.sessionId, 'S'.repeat(22));
  assert.ok(Object.isFrozen(principal));
  assert.equal(verifier.take(endpointOf()), null);
});

test('a key other than the descriptor key is refused', async () => {
  const lib = await load();
  const { ada, bob, judge } = await pairOf(lib);
  const eve = await single(lib, 'peer-eve');
  const audience = bob.device.deviceId;
  const key = await keyOf(lib, eve.device.record);
  assert.equal(
    await judge(await peerOf(lib, ada, audience, { key })),
    'peer/key',
  );
  const algorithm = 'ECDSA';
  const other = await peerOf(lib, ada, audience, { algorithm });
  assert.equal(await judge(other), 'peer/key');
});

test('a device other than the one asked for is refused', async () => {
  const lib = await load();
  const { bob, judge } = await pairOf(lib);
  const eve = await single(lib, 'peer-eve');
  const audience = bob.device.deviceId;
  assert.equal(await judge(await peerOf(lib, eve, audience)), 'peer/device');
  const id = bob.device.deviceId;
  const self = verifierOf(lib, id, id);
  assert.equal(await self.judge(await peerOf(lib, bob, id)), 'peer/self');
});

test('a hello to another audience or in a wrong role is refused', async () => {
  const lib = await load();
  const { ada, bob, judge } = await pairOf(lib);
  const carol = await single(lib, 'peer-carol');
  const other = await peerOf(lib, ada, carol.device.deviceId);
  assert.equal(await judge(other), 'auth/audience');
  const audience = bob.device.deviceId;
  const role = await peerOf(lib, ada, audience, { role: 'responder' });
  assert.equal(await judge(role), 'peer/role');
  const initiator = verifierOf(lib, ada.device.deviceId, bob.device.deviceId, {
    role: 'initiator',
  });
  const asked = { role: 'responder' };
  const own = await peerOf(lib, bob, ada.device.deviceId, asked);
  assert.equal(await initiator.judge(own), 'auth/audience');
  const right = await peerOf(lib, bob, bob.device.deviceId, asked);
  assert.equal(await initiator.judge(right), 'accepted');
});

test('an empty or malformed binding is refused', async () => {
  const lib = await load();
  const { ada, bob, judge } = await pairOf(lib);
  const audience = bob.device.deviceId;
  const bindings = ['', 'dtls||x', 'dtls|a', 'tls|a|b', 'dtls|a|b|c', null];
  for (const binding of bindings) {
    const peer = await peerOf(lib, ada, audience, { binding });
    assert.equal(await judge(peer), 'peer/binding');
  }
});

test('a device missing from its own membership is refused', async () => {
  const lib = await load();
  const { w } = await build.chain(lib);
  const store = await storeOf(lib, w.genesis.text);
  const stranger = {
    device: w.devices.n,
    genesis: w.genesis.text,
    store,
    userId: w.genesis.userId,
  };
  assert.equal(await codeOf(credentialOf(lib, stranger)), 'auth/not-member');
  const { head, state } = await store.status();
  const credential = {
    v: 1,
    descriptor: w.devices.n.record,
    head,
    gen: state.gen,
    seq: state.seq,
    proof: { genesis: w.genesis.text, events: [] },
  };
  const me = (await single(lib, 'peer-bob')).device.deviceId;
  const ctx = verifierOf(lib, me, w.devices.n.deviceId);
  const peer = await peerOf(lib, (await pairOf(lib)).ada, me);
  const key = await keyOf(lib, w.devices.n.record);
  const found = await ctx.judge({ ...peer, key, credential });
  assert.equal(found, 'auth/inactive');
});

test('revoked devices, stale positions and unknown heads fail', async () => {
  const lib = await load();
  const { w, events } = await build.chain(lib);
  const full = await storeOf(lib, w.genesis.text);
  for (const text of events) await full.submit(text);
  const early = await storeOf(lib, w.genesis.text);
  for (const text of events.slice(0, 2)) await early.submit(text);
  const { b, c } = w.devices;
  const user = (device, store) => ({
    device,
    genesis: w.genesis.text,
    store,
    userId: w.genesis.userId,
  });
  const me = (await single(lib, 'peer-bob')).device.deviceId;
  const cache = lib.cache.createMembershipCache();
  const warm = verifierOf(lib, me, b.deviceId, { cache });
  assert.equal(
    await warm.judge(await peerOf(lib, user(b, full), me)),
    'accepted',
  );
  const cold = verifierOf(lib, me, c.deviceId, { cache });
  const stale = await peerOf(lib, user(c, early), me);
  assert.equal(await cold.judge(stale), 'auth/revoked');
  const fresh = verifierOf(lib, me, b.deviceId);
  const peer = await peerOf(lib, user(b, full), me);
  const moved = { ...peer.credential, gen: peer.credential.gen + 1 };
  assert.notEqual(
    await fresh.judge({ ...peer, credential: moved }),
    'accepted',
  );
  const unknown = { ...peer.credential, head: 'e'.repeat(64) };
  const other = verifierOf(lib, me, b.deviceId);
  assert.notEqual(
    await other.judge({ ...peer, credential: unknown }),
    'accepted',
  );
  assert.ok(fresh.reports.length === 1 && other.reports.length === 1);
});

test('the expected device and user are enforced', async () => {
  const lib = await load();
  const { ada, bob } = await pairOf(lib);
  const me = bob.device.deviceId;
  const remote = ada.device.deviceId;
  const peer = await peerOf(lib, ada, me);
  const wrong = 'f'.repeat(64);
  const pinned = verifierOf(lib, me, remote, {
    expected: async () => ({ deviceId: remote, userId: ada.userId }),
  });
  assert.equal(await pinned.judge(peer), 'accepted');
  const device = verifierOf(lib, me, remote, {
    expected: () => ({ deviceId: wrong }),
  });
  assert.equal(await device.judge(peer), 'peer/device');
  const user = verifierOf(lib, me, remote, {
    expected: () => ({ deviceId: remote, userId: wrong }),
  });
  assert.equal(await user.judge(peer), 'peer/user');
  const changed = verifierOf(lib, me, remote, {
    expected: async () => {
      throw new Error('peer/changed');
    },
  });
  assert.equal(await changed.judge(peer), 'peer/changed');
  assert.equal(changed.verifier.take(endpointOf()), null);
});

test('a hanging check times out within the session deadline', async () => {
  const lib = await load();
  const { ada, bob } = await pairOf(lib);
  const held = gate();
  const ctx = verifierOf(lib, bob.device.deviceId, ada.device.deviceId, {
    expected: () => held.promise,
    timeout: 40,
  });
  const peer = await peerOf(lib, ada, bob.device.deviceId);
  assert.equal(await ctx.judge(peer), 'peer/timeout');
  held.release({ deviceId: ada.device.deviceId });
  await tick(20);
  assert.equal(ctx.verifier.take(endpointOf()), null);
  assert.ok(lib.session.VERIFY_MS < 10000);
});

test('a reset during verification discards its result', async () => {
  const lib = await load();
  const { ada, bob } = await pairOf(lib);
  const held = gate();
  let asked = false;
  const ctx = verifierOf(lib, bob.device.deviceId, ada.device.deviceId, {
    expected: () => {
      asked = true;
      return held.promise;
    },
  });
  const peer = await peerOf(lib, ada, bob.device.deviceId);
  const running = ctx.verifier.verify(peer);
  await until(() => asked);
  ctx.verifier.reset();
  held.release({ deviceId: ada.device.deviceId });
  assert.equal(await running, false);
  assert.equal(ctx.verifier.take(endpointOf()), null);
  assert.deepEqual(ctx.reports, []);
});

test('a later refusal withdraws an earlier acceptance', async () => {
  const lib = await load();
  const { ada, bob, verifier, judge } = await pairOf(lib);
  const peer = await peerOf(lib, ada, bob.device.deviceId);
  assert.equal(await judge(peer), 'accepted');
  assert.equal(await judge({ ...peer, binding: '' }), 'peer/binding');
  assert.equal(verifier.take(endpointOf()), null);
});

test('oversized or malformed credentials are refused unread', async () => {
  const lib = await load();
  const { ada, bob } = await pairOf(lib);
  const me = bob.device.deviceId;
  const peer = await peerOf(lib, ada, me);
  const { credential } = peer;
  const events = Array.from({ length: 65 }, () => 'x');
  const proof = { genesis: credential.proof.genesis, events };
  const pad = 'x'.repeat(lib.session.CREDENTIAL_MAX_BYTES);
  const cases = [
    [{ ...credential, proof }, 'auth/proof-size'],
    [{ ...credential, v: 2 }, 'peer/credential'],
    [{ ...credential, extra: 1 }, 'peer/credential'],
    [{ ...credential, gen: '1' }, 'auth/position'],
    [{ ...credential, head: 'x' }, 'auth/head'],
    ['credential', 'peer/credential'],
    [null, 'peer/credential'],
  ];
  for (const [value, code] of cases) {
    const cache = lib.cache.createMembershipCache();
    const ctx = verifierOf(lib, me, ada.device.deviceId, { cache });
    assert.equal(await ctx.judge({ ...peer, credential: value }), code);
    assert.equal(cache.size(), 0);
  }
  const cache = lib.cache.createMembershipCache();
  const ctx = verifierOf(lib, me, ada.device.deviceId, { cache });
  const large = {
    ...credential,
    descriptor: { ...credential.descriptor, pad },
  };
  assert.notEqual(await ctx.judge({ ...peer, credential: large }), 'accepted');
  assert.equal(cache.size(), 0);
  assert.equal(lib.session.CREDENTIAL_MAX_BYTES, lib.auth.RESPONSE_MAX_BYTES);
});

const supported = async () => ({ supported: true, suite: 'x', missing: [] });

const serviceOf = async (lib, open = {}) => {
  const env = await identityEnvironment({}, open);
  const service = lib.service.createIdentityService({
    check: supported,
    createEnv: () => env,
  });
  return { env, service };
};

const inputOf = (lib, label, size = lib.session.HASH_BYTES) =>
  lib.canonical.concat(
    lib.canonical.utf8(label),
    crypto.getRandomValues(new Uint8Array(size)),
  );

test('the signer signs only handshake transcripts', async () => {
  const lib = await load();
  const { service } = await serviceOf(lib);
  const { b64u, unb64u } = lib.canonical;
  const credential = await service.api.credential();
  const key = unb64u(credential.descriptor.sign);
  for (const label of lib.session.SIGN_LABELS) {
    const data = inputOf(lib, label);
    const { signature } = await service.api.sign({ data: b64u(data) });
    const bytes = unb64u(signature, 64);
    assert.ok(await lib.suite.verifyBytes(key, data, bytes));
  }
  const [label] = lib.session.SIGN_LABELS;
  const prefix = lib.canonical.prefix('device');
  const refused = [
    crypto.getRandomValues(new Uint8Array(51)),
    lib.canonical.concat(prefix, new Uint8Array(32)),
    inputOf(lib, label, 31),
    inputOf(lib, label, 33),
    inputOf(lib, 'metacom/1 identity probe'),
    inputOf(lib, 'metacom/1 initiatoR'),
  ];
  for (const data of refused) {
    const result = service.api.sign({ data: b64u(data) });
    assert.equal(await codeOf(result), 'identity/sign-input');
  }
  for (const data of [7, 'not base64url!', 'A'.repeat(200), undefined]) {
    assert.equal(
      await codeOf(service.api.sign({ data })),
      'identity/sign-input',
    );
  }
  assert.equal(await codeOf(service.api.sign()), 'identity/sign-input');
});

test('the signer refuses bursts and exposes no key material', async () => {
  const lib = await load();
  const { service } = await serviceOf(lib);
  const { b64u } = lib.canonical;
  const [label] = lib.session.SIGN_LABELS;
  const { SIGN_BURST } = lib.service;
  assert.ok(SIGN_BURST >= 2 * lib.mesh.LINK_LIMIT);
  let refused = 0;
  let text = '';
  for (let i = 0; i < SIGN_BURST + 4; i++) {
    const data = b64u(inputOf(lib, label));
    try {
      text += JSON.stringify(await service.api.sign({ data }));
    } catch (error) {
      if (error.code === 'identity/rate') refused++;
    }
  }
  assert.equal(refused, 4);
  text += JSON.stringify(await service.api.credential());
  assert.ok(!text.includes('pkcs8'));
  assert.ok(!text.includes('privateKey'));
});

const unlockKey = () =>
  crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);

test('the signer refuses a locked key and an identity not ready', async () => {
  const lib = await load();
  const { env, service } = await serviceOf(lib, {
    unlockKey: await unlockKey(),
  });
  const { b64u } = lib.canonical;
  const [label] = lib.session.SIGN_LABELS;
  const data = b64u(inputOf(lib, label));
  await service.api.sign({ data });
  await env.storage.keys.lock();
  assert.equal(await codeOf(service.api.sign({ data })), 'identity/locked');
  assert.equal(await codeOf(service.api.credential()), 'identity/locked');
  const unavailable = lib.service.createIdentityService({
    createEnv: () => {
      const error = new Error('identity/unavailable');
      error.code = 'identity/unavailable';
      throw error;
    },
  });
  const sign = unavailable.api.sign({ data });
  assert.equal(await codeOf(sign), 'identity/unavailable');
  const credential = unavailable.api.credential();
  assert.equal(await codeOf(credential), 'identity/unavailable');
});

test('a refused signature does not spend the burst budget', async () => {
  const lib = await load();
  const { env, service } = await serviceOf(lib);
  const { b64u } = lib.canonical;
  const [label] = lib.session.SIGN_LABELS;
  const data = () => b64u(inputOf(lib, label));
  await service.api.ready();
  const { keys } = env.storage;
  const locked = { get: () => 'locked', configurable: true };
  Object.defineProperty(keys, 'state', locked);
  for (let i = 0; i < 40; i++) {
    const code = await codeOf(service.api.sign({ data: data() }));
    assert.equal(code, 'identity/locked');
  }
  delete keys.state;
  const signed = await service.api.sign({ data: data() });
  assert.equal(typeof signed.signature, 'string');
});

test('a credential is built once per membership position', async () => {
  const lib = await load();
  const { service } = await serviceOf(lib);
  const first = await service.api.credential();
  assert.equal(await service.api.credential(), first);
  const { deviceId } = await service.api.identity();
  const signPrivate = await service.use((keys) => keys.signPrivate);
  await service.useMembership(async (store) => {
    const { state } = await store.status();
    const event = await lib.membership.createPermissions({
      state,
      issuer: deviceId,
      signPrivate,
      device: deviceId,
      perms: state.devices.get(deviceId).perms.filter((p) => p !== 'relay'),
    });
    await store.submit(event.text);
  });
  const moved = await service.api.credential();
  assert.notEqual(moved, first);
  assert.notEqual(moved.head, first.head);
  assert.equal(moved.seq, first.seq + 1);
  assert.equal(await service.api.credential(), moved);
  const many = [];
  for (let i = 0; i < 40; i++) many.push(service.api.credential());
  for (const found of await Promise.all(many)) assert.equal(found, moved);
});

test('a credential is canonical, bounded and carries its proof', async () => {
  const lib = await load();
  const { service } = await serviceOf(lib);
  const credential = await service.api.credential();
  assert.deepEqual(Object.keys(credential).sort(), [
    'descriptor',
    'gen',
    'head',
    'proof',
    'seq',
    'v',
  ]);
  assert.deepEqual(Object.keys(credential.proof).sort(), ['events', 'genesis']);
  const renamed = { ...credential, anchored: credential.proof };
  delete renamed.proof;
  const read = () => lib.session.readCredential(renamed);
  assert.equal(codeOfSync(read), 'peer/credential');
  assert.deepEqual(lib.session.readCredential(credential), credential);
  const size = lib.canonical.canonical(credential).length;
  assert.ok(size <= lib.session.CREDENTIAL_MAX_BYTES);
  const { deviceId } = await service.api.identity();
  assert.equal(credential.descriptor.deviceId, deviceId);
  assert.deepEqual(Object.keys(service.api).sort(), [
    'capabilities',
    'credential',
    'identity',
    'membership',
    'ready',
    'reset',
    'sign',
    'state',
  ]);
});

const hubOf = (lib) => {
  const meshes = new Map();
  const raw = new Map();
  const entries = [];
  const hub = { meshes, raw, entries, rewrite: (message) => message };
  hub.deliver = (message) => {
    const changed = hub.rewrite(message);
    if (!changed) return;
    queueMicrotask(() => {
      const listener = raw.get(changed.target);
      if (listener) return void listener(changed);
      meshes.get(changed.target)?.receive(changed);
    });
  };
  hub.signaling = (localId) => ({
    send: async (message) => hub.deliver(message),
    subscribe: (listener) => {
      raw.set(localId, listener);
      return () => raw.delete(localId);
    },
    close: () => {},
  });
  hub.Emitter = lib.util.Emitter;
  return hub;
};

const countOf = (api) => {
  const calls = { credential: 0, sign: 0 };
  const source = {
    ...api,
    credential: () => {
      calls.credential++;
      return api.credential();
    },
    sign: (args) => {
      calls.sign++;
      return api.sign(args);
    },
  };
  return { calls, source };
};

const deviceOf = async (lib, hub, options = {}) => {
  const { service } = await serviceOf(lib);
  const identity = await service.api.identity();
  const { calls, source } = countOf(service.api);
  const { Emitter } = hub;
  const send = async ({ message }) => {
    hub.deliver(message);
    return true;
  };
  const signal = Object.assign(new Emitter(), { send });
  const list = async () => hub.entries.slice();
  const presence = Object.assign(new Emitter(), { announce: list, list });
  const peersignal = new Emitter();
  const api = { presence, signal, peersignal };
  const app = {
    deviceId: identity.deviceId,
    identity: { ...source, ...options.identity },
    connected: true,
    username: 'test',
    api,
    metacom: { load: async () => {}, api },
  };
  return { app, identity, service, calls };
};

const meshOf = (lib, hub, device, options) => {
  const mesh = new lib.mesh.Mesh(device.app, options);
  const errors = [];
  const events = [];
  mesh.on('error', (error) => errors.push(error.code ?? error.message));
  mesh.on('pairing', (message) => events.push(message));
  mesh.on('sync', (message) => events.push(message));
  hub.meshes.set(device.app.deviceId, mesh);
  return { mesh, errors, events, ...device };
};

const online = (hub, ...ids) => {
  for (const peer of ids) hub.entries.push({ peer, status: 'online' });
};

const ordered = (one, two) =>
  one.app.deviceId < two.app.deviceId ? [one, two] : [two, one];

const linked = (side, other) => {
  const link = side.mesh.links.get(other.app.deviceId);
  return link?.connected === true && link.principal !== null;
};

test('two devices open a mesh session and learn each other', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const one = meshOf(lib, hub, await deviceOf(lib, hub));
  const two = meshOf(lib, hub, await deviceOf(lib, hub));
  t.after(() => [one, two].forEach((side) => side.mesh.stop()));
  online(hub, one.app.deviceId, two.app.deviceId);
  one.mesh.start();
  two.mesh.start();
  await until(() => linked(one, two) && linked(two, one));
  const [answerer, offerer] = ordered(one, two);
  const left = answerer.mesh.links.get(offerer.app.deviceId);
  const right = offerer.mesh.links.get(answerer.app.deviceId);
  assert.equal(left.role, 'answerer');
  assert.equal(left.principal.deviceId, offerer.app.deviceId);
  assert.equal(left.principal.userId, offerer.identity.userId);
  assert.equal(right.principal.deviceId, answerer.app.deviceId);
  assert.equal(right.principal.role, 'peer');
  assert.equal(left.principal.sessionId, right.principal.sessionId);
  assert.equal(
    answerer.mesh.pins.get(offerer.app.deviceId),
    offerer.identity.userId,
  );
  assert.equal(answerer.calls.sign, 1);
  assert.equal(offerer.calls.sign, 1);
  const message = { device: answerer.app.deviceId, kind: 'offer', id: 'p1' };
  assert.ok(offerer.mesh.pairingOut({ ...message, text: 'hello' }));
  await until(() => answerer.events.length === 1);
  assert.equal(answerer.events[0].from, offerer.app.deviceId);
  const back = { device: offerer.app.deviceId, kind: 'offer', id: 'p2' };
  assert.ok(answerer.mesh.pairingOut({ ...back, text: 'hi' }));
  await until(() => offerer.events.length === 1);
  assert.equal(offerer.events[0].from, answerer.app.deviceId);
  assert.deepEqual([...one.errors, ...two.errors], []);
});

const EARLY = [
  ['pairing/deliver', { kind: 'offer', id: 'early', text: 'x' }],
  ['sync/deliver', { text: 'early' }],
];

const injectEarly = () => {
  const channels = [];
  for (const peer of RtcMockPeer.peers.values()) {
    const { channel } = peer;
    if (!peer.offered || channel?.readyState !== 'open') continue;
    for (const [method, args] of EARLY) {
      const id = `early-${method}`;
      channel.inject(JSON.stringify({ type: 'call', id, method, args }));
    }
    channels.push(channel);
  }
  return channels;
};

const parse = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const earlyAnswers = (channel) =>
  channel
    .received()
    .map(parse)
    .filter((packet) => packet?.id?.startsWith?.('early-'));

test('early calls are refused and the session then establishes', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const one = meshOf(lib, hub, await deviceOf(lib, hub));
  const two = meshOf(lib, hub, await deviceOf(lib, hub));
  t.after(() => [one, two].forEach((side) => side.mesh.stop()));
  const [answerer, offerer] = ordered(one, two);
  const held = gate();
  let asked = false;
  const expected = answerer.mesh.expected.bind(answerer.mesh);
  answerer.mesh.expected = async (remote) => {
    asked = true;
    await held.promise;
    return expected(remote);
  };
  online(hub, one.app.deviceId, two.app.deviceId);
  one.mesh.start();
  two.mesh.start();
  await until(() => asked);
  const channels = injectEarly();
  assert.equal(channels.length, 1);
  const [channel] = channels;
  await tick(50);
  const link = answerer.mesh.links.get(offerer.app.deviceId);
  assert.equal(link.connected, false);
  assert.equal(link.principal, null);
  held.release();
  await until(() => earlyAnswers(channel).length === EARLY.length);
  for (const packet of earlyAnswers(channel)) {
    assert.equal(packet.type, 'callback');
    assert.equal(packet.error?.code, 'EPROTECTION');
  }
  await until(() => linked(answerer, offerer) && linked(offerer, answerer));
  assert.deepEqual(answerer.events, []);
  assert.deepEqual(offerer.events, []);
  const message = { device: answerer.app.deviceId, kind: 'offer', id: 'p1' };
  assert.ok(offerer.mesh.pairingOut({ ...message, text: 'after' }));
  await until(() => answerer.events.length === 1);
  assert.equal(answerer.events[0].text, 'after');
});

const strangerOf = async (lib, hub, target, protection) => {
  const localId = 'f'.repeat(64);
  const rtc = {
    localId,
    peerId: target,
    role: 'offerer',
    signaling: hub.signaling(localId),
    configuration: { iceServers: [] },
  };
  const options = { transport: 'webrtc', rtc, reconnectTimeout: 50 };
  if (protection) options.protection = protection;
  const client = lib.metacom.Metacom.create(target, options);
  const seen = { open: 0, errors: [] };
  client.on('open', () => seen.open++);
  client.on('error', (error) => seen.errors.push(error.code));
  client.open().catch((error) => seen.errors.push(error.code));
  return { client, seen, localId };
};

test('a stranger without a session reaches no mesh unit', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const ada = meshOf(lib, hub, await deviceOf(lib, hub));
  t.after(() => ada.mesh.stop());
  const target = ada.app.deviceId;
  const stranger = await strangerOf(lib, hub, target);
  t.after(() => stranger.client.close());
  online(hub, target, stranger.localId);
  ada.mesh.start();
  await until(() => stranger.seen.open === 1);
  const [channel] = injectEarly();
  await until(() => earlyAnswers(channel).length === EARLY.length);
  for (const packet of earlyAnswers(channel)) {
    assert.equal(packet.error?.code, 'EPROTECTION');
  }
  await stranger.client.load('pairing').catch(() => {});
  await tick(100);
  const link = ada.mesh.links.get(stranger.localId);
  assert.equal(link.connected, false);
  assert.equal(link.principal, null);
  assert.deepEqual(ada.events, []);
  assert.equal(ada.calls.sign, 0);
});

test('a stranger claiming another device id is refused for good', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const ada = meshOf(lib, hub, await deviceOf(lib, hub));
  t.after(() => ada.mesh.stop());
  const target = ada.app.deviceId;
  const { service } = await serviceOf(lib);
  const { handshakeIdentity } = lib.session;
  const { calls, source } = countOf(service.api);
  const protection = {
    session: 'required',
    identity: handshakeIdentity(source),
    verify: () => true,
  };
  const stranger = await strangerOf(lib, hub, target, protection);
  t.after(() => stranger.client.close());
  online(hub, target, stranger.localId);
  ada.mesh.start();
  await until(() => ada.errors.includes('peer/device'));
  await tick(300);
  assert.equal(ada.mesh.links.has(stranger.localId), false);
  const cooldown = ada.mesh.cooldowns.get(stranger.localId);
  assert.equal(cooldown.delay, lib.mesh.RETRY_MS);
  assert.ok(cooldown.until > Date.now() + 20_000);
  assert.equal(stranger.seen.open, 0);
  assert.equal(calls.sign, 1);
  assert.equal(ada.errors.filter((code) => code === 'peer/device').length, 1);
});

const rewriteSdp = (hub, change) => {
  hub.rewrite = (message) => {
    const sdp = message.description?.sdp;
    if (typeof sdp !== 'string') return message;
    const description = { ...message.description, sdp: change(sdp, message) };
    return { ...message, description };
  };
};

const failedPair = async (lib, change, t) => {
  const hub = hubOf(lib);
  const one = meshOf(lib, hub, await deviceOf(lib, hub));
  const two = meshOf(lib, hub, await deviceOf(lib, hub));
  t.after(() => [one, two].forEach((side) => side.mesh.stop()));
  rewriteSdp(hub, change);
  online(hub, one.app.deviceId, two.app.deviceId);
  one.mesh.start();
  two.mesh.start();
  await tick(400);
  assert.ok(!linked(one, two) && !linked(two, one));
  assert.deepEqual([...one.events, ...two.events], []);
  return { one, two };
};

const FINGERPRINT = /a=fingerprint:[^\n]*/;

test('substituted signaling fingerprints break the binding', async (t) => {
  const lib = await load();
  const forged = 'a=fingerprint:sha-256 EE:EE:EE';
  const offer = (sdp, message) =>
    message.description.type === 'offer'
      ? sdp.replace(FINGERPRINT, forged)
      : sdp;
  const { one, two } = await failedPair(lib, offer, t);
  assert.ok(one.calls.sign + two.calls.sign <= 1);
  const both = (sdp) => sdp.replace(FINGERPRINT, forged);
  await failedPair(lib, both, t);
});

test('a missing or a second fingerprint opens no session', async (t) => {
  const lib = await load();
  const missing = (sdp) => sdp.replace(FINGERPRINT, '');
  const first = await failedPair(lib, missing, t);
  assert.equal(first.one.calls.sign + first.two.calls.sign, 0);
  const second = (sdp) => `${sdp}\na=fingerprint:sha-256 DD:DD:DD`;
  const other = await failedPair(lib, second, t);
  assert.equal(other.one.calls.sign + other.two.calls.sign, 0);
});

test('a worker failure ends the handshake closed', async (t) => {
  const lib = await load();
  const off = async () => {
    const error = new Error('identity/off');
    error.code = 'identity/off';
    throw error;
  };
  const hub = hubOf(lib);
  const failing = await deviceOf(lib, hub, { identity: { credential: off } });
  const one = meshOf(lib, hub, failing);
  const two = meshOf(lib, hub, await deviceOf(lib, hub));
  t.after(() => [one, two].forEach((side) => side.mesh.stop()));
  online(hub, one.app.deviceId, two.app.deviceId);
  one.mesh.start();
  two.mesh.start();
  await tick(400);
  assert.ok(!linked(one, two) && !linked(two, one));
  assert.equal(one.calls.sign, 0);
});

const rawPairOf = async (lib, t, policies) => {
  const hub = hubOf(lib);
  const { Metacom, MetacomPeer } = lib.metacom;
  const ids = [randomHex(), randomHex()];
  const [host, guest] = ids;
  const rtcOf = (localId, peerId, role) => ({
    localId,
    peerId,
    role,
    signaling: hub.signaling(localId),
    configuration: { iceServers: [] },
  });
  const served = [];
  const peer = new MetacomPeer({
    rtc: rtcOf(host, guest, 'answerer'),
    protection: { session: 'required', ...policies.host },
  });
  peer.register(
    'pairing',
    { deliver: async (m) => served.push(m) },
    {
      protect: true,
    },
  );
  const seen = { open: 0, failed: 0 };
  peer.on('error', () => seen.failed++);
  const client = Metacom.create(host, {
    transport: 'webrtc',
    rtc: rtcOf(guest, host, 'offerer'),
    protection: { session: 'required', ...policies.guest },
    reconnectTimeout: 50,
  });
  client.on('open', () => seen.open++);
  client.on('error', () => seen.failed++);
  t.after(() => {
    client.close();
    peer.close();
  });
  peer.open().catch(() => {});
  client.open().catch(() => {});
  await until(() => seen.open > 0 || seen.failed > 0);
  await tick(50);
  return { peer, client, seen, served, ids };
};

test('only a strict true from verify accepts a peer', async (t) => {
  const lib = await load();
  const { service } = await serviceOf(lib);
  const other = await serviceOf(lib);
  const { handshakeIdentity } = lib.session;
  const answers = [1, {}, 'true', null];
  for (const answer of answers) {
    const pair = await rawPairOf(lib, t, {
      host: {
        identity: handshakeIdentity(service.api),
        verify: () => answer,
        requireKey: true,
      },
      guest: {
        identity: handshakeIdentity(other.service.api),
        verify: () => true,
      },
    });
    assert.equal(pair.seen.open, 0);
    assert.equal(
      pair.peer.protection(pair.ids[1])?.endpoint?.state === 'established',
      false,
    );
  }
  const thrown = await rawPairOf(lib, t, {
    host: { identity: handshakeIdentity(service.api), verify: () => true },
    guest: {
      identity: handshakeIdentity(other.service.api),
      verify: () => {
        throw new Error('no');
      },
    },
  });
  assert.equal(thrown.seen.open, 0);
});

test('a signature replayed from another session is refused', async (t) => {
  const lib = await load();
  const { service } = await serviceOf(lib);
  const other = await serviceOf(lib);
  const { handshakeIdentity } = lib.session;
  const recorded = [];
  const recording = {
    ...other.service.api,
    sign: async (args) => {
      const given = await other.service.api.sign(args);
      recorded.push(given);
      return given;
    },
  };
  const policies = (source) => ({
    host: {
      identity: handshakeIdentity(service.api),
      verify: () => true,
      requireKey: true,
    },
    guest: { identity: handshakeIdentity(source), verify: () => true },
  });
  const first = await rawPairOf(lib, t, policies(recording));
  assert.equal(first.seen.open, 1);
  first.client.close();
  first.peer.close();
  const replaying = { ...other.service.api, sign: async () => recorded[0] };
  const second = await rawPairOf(lib, t, policies(replaying));
  assert.equal(second.seen.open, 0);
});

const RETRY = { retry: 100, retryMax: 400 };

const cycleOf = (lib, delay) =>
  delay +
  lib.mesh.HANDSHAKE_MS.answerer +
  lib.metacom.RECONNECT_TIMEOUT_MS +
  3000;

const rated = () => {
  const error = new Error('identity/rate');
  error.code = 'identity/rate';
  return error;
};

const limitedOf = async (lib, hub) => {
  const state = { exhausted: true, refused: 0 };
  const device = await deviceOf(lib, hub);
  const { sign } = device.app.identity;
  device.app.identity.sign = async (args) => {
    if (!state.exhausted) return sign(args);
    state.refused++;
    throw rated();
  };
  return { device, state };
};

test('retry delays double from the first and stop at the cap', async () => {
  const lib = await load();
  const { nextRetry, RETRY_MS, RETRY_MAX_MS } = lib.mesh;
  assert.equal(RETRY_MS, 30_000);
  assert.equal(RETRY_MAX_MS, 600_000);
  const timing = { retry: RETRY_MS, retryMax: RETRY_MAX_MS };
  const delays = [];
  let delay = 0;
  for (let i = 0; i < 7; i++) {
    delay = nextRetry(delay, timing);
    delays.push(delay / 1000);
  }
  assert.deepEqual(delays, [30, 60, 120, 240, 480, 600, 600]);
});

test('an exhausted signer fails a link, back after cooldown', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const limited = await limitedOf(lib, hub);
  const one = meshOf(lib, hub, limited.device, RETRY);
  const two = meshOf(lib, hub, await deviceOf(lib, hub), RETRY);
  t.after(() => [one, two].forEach((side) => side.mesh.stop()));
  online(hub, one.app.deviceId, two.app.deviceId);
  one.mesh.start();
  two.mesh.start();
  const remote = two.app.deviceId;
  await until(() => one.mesh.cooldowns.has(remote), cycleOf(lib, 0));
  assert.equal(one.mesh.links.has(remote), false);
  assert.equal(one.mesh.cooldowns.get(remote).delay, RETRY.retry);
  assert.ok(limited.state.refused >= 1);
  limited.state.exhausted = false;
  await until(
    () => linked(one, two) && linked(two, one),
    cycleOf(lib, RETRY.retry),
  );
  assert.equal(one.mesh.cooldowns.has(remote), false);
  assert.equal(two.mesh.cooldowns.has(one.app.deviceId), false);
});

test('a late verification cools down, then a new handshake runs', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const timing = { ...RETRY, verify: 60 };
  const one = meshOf(lib, hub, await deviceOf(lib, hub), timing);
  const two = meshOf(lib, hub, await deviceOf(lib, hub), timing);
  t.after(() => [one, two].forEach((side) => side.mesh.stop()));
  const [answerer, offerer] = ordered(one, two);
  const held = gate();
  let slow = true;
  const expected = answerer.mesh.expected.bind(answerer.mesh);
  answerer.mesh.expected = async (remote) => {
    if (slow) await held.promise;
    return expected(remote);
  };
  online(hub, one.app.deviceId, two.app.deviceId);
  one.mesh.start();
  two.mesh.start();
  const remote = offerer.app.deviceId;
  await until(() => answerer.mesh.cooldowns.has(remote), cycleOf(lib, 0));
  assert.ok(answerer.errors.includes('peer/timeout'));
  assert.equal(answerer.mesh.links.has(remote), false);
  const signed = offerer.calls.sign;
  slow = false;
  held.release();
  await until(
    () => linked(answerer, offerer) && linked(offerer, answerer),
    cycleOf(lib, RETRY.retry),
  );
  assert.ok(offerer.calls.sign > signed);
  assert.equal(answerer.mesh.cooldowns.has(remote), false);
});

const pairOfLimited = async (lib, hub, timing, role) => {
  const first = await limitedOf(lib, hub);
  const second = await limitedOf(lib, hub);
  const one = meshOf(lib, hub, first.device, timing);
  const two = meshOf(lib, hub, second.device, timing);
  const isFirst = one.app.deviceId < two.app.deviceId === (role === 'answerer');
  const [failing, other] = isFirst ? [one, two] : [two, one];
  const [state, steady] = isFirst
    ? [first.state, second.state]
    : [second.state, first.state];
  steady.exhausted = false;
  return { failing, other, state };
};

test('a cooldown ends when its timer fires, the clock behind', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const timing = { retry: 200, retryMax: 800 };
  const pair = await pairOfLimited(lib, hub, timing, 'offerer');
  const { failing, other, state } = pair;
  t.after(() => [failing, other].forEach((side) => side.mesh.stop()));
  online(hub, failing.app.deviceId, other.app.deviceId);
  failing.mesh.start();
  other.mesh.start();
  const remote = other.app.deviceId;
  await until(() => failing.mesh.cooldowns.has(remote));
  const realNow = Date.now;
  Date.now = () => realNow() - 60_000;
  t.after(() => {
    Date.now = realNow;
  });
  state.exhausted = false;
  const bound = cycleOf(lib, timing.retry);
  await until(() => linked(failing, other) && linked(other, failing), bound);
  assert.equal(failing.mesh.cooldowns.has(remote), false);
});

const strayOf = (source, target) => ({
  protocol: 'metacom:rtc',
  version: 1,
  source,
  target,
  generation: crypto.randomUUID(),
  candidate: { candidate: '' },
});

test('no link is built inside the cooldown', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const timing = { retry: 60_000, retryMax: 60_000 };
  const pair = await pairOfLimited(lib, hub, timing, 'offerer');
  const { failing, other, state } = pair;
  t.after(() => [failing, other].forEach((side) => side.mesh.stop()));
  online(hub, failing.app.deviceId, other.app.deviceId);
  failing.mesh.start();
  other.mesh.start();
  const remote = other.app.deviceId;
  const self = failing.app.deviceId;
  await until(() => failing.mesh.cooldowns.has(remote), cycleOf(lib, 0));
  const refused = state.refused;
  state.exhausted = false;
  failing.mesh.update(hub.entries.slice());
  assert.equal(failing.mesh.receive(strayOf(remote, self)), true);
  await tick(200);
  assert.equal(failing.mesh.links.has(remote), false);
  assert.equal(state.refused, refused);
  assert.equal(failing.mesh.cooldowns.get(remote).delay, timing.retry);
});

test('delays double after each failure and stop at the cap', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const timing = { retry: 300, retryMax: 1200 };
  const pair = await pairOfLimited(lib, hub, timing, 'offerer');
  const { failing, other } = pair;
  t.after(() => [failing, other].forEach((side) => side.mesh.stop()));
  online(hub, failing.app.deviceId, other.app.deviceId);
  failing.mesh.start();
  other.mesh.start();
  const remote = other.app.deviceId;
  const { cooldowns } = failing.mesh;
  const failedAfter = (last) => () => {
    const found = cooldowns.get(remote);
    return found !== undefined && found !== last;
  };
  let last = null;
  const delays = [];
  for (let i = 0; i < 4; i++) {
    await until(failedAfter(last), cycleOf(lib, last?.delay ?? 0));
    last = cooldowns.get(remote);
    delays.push(last.delay);
    assert.equal(failing.mesh.links.has(remote), false);
  }
  assert.deepEqual(delays, [300, 600, 1200, 1200]);
});

const boardOf = async () => {
  const { createProtectionBoard } = await import(
    `${STATIC}protection-board.js`
  );
  return createProtectionBoard();
};

const pairOnBoards = async (lib, hub, timing) => {
  const boards = [await boardOf(), await boardOf()];
  const first = await deviceOf(lib, hub);
  const second = await deviceOf(lib, hub);
  const one = meshOf(lib, hub, first, { ...timing, board: boards[0] });
  const two = meshOf(lib, hub, second, { ...timing, board: boards[1] });
  return { one, two, boards };
};

test('a link is on the board while it lasts, with its owner', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const { one, two, boards } = await pairOnBoards(lib, hub, RETRY);
  t.after(() => [one, two].forEach((side) => side.mesh.stop()));
  const [board] = boards;
  const remote = two.app.deviceId;
  online(hub, one.app.deviceId, remote);
  one.mesh.start();
  two.mesh.start();
  await until(() => linked(one, two) && linked(two, one));
  const label = 'Direct, end-to-end encrypted';
  assert.equal(board.state(`mesh:${remote}`).description.label, label);
  assert.equal(board.describeOwner(two.identity.userId).label, label);
  assert.equal(board.summary.notice, '');
  assert.equal(board.summary.descriptions.length, 0);
  one.mesh.dropDevice(remote);
  assert.equal(board.state(`mesh:${remote}`), null);
  assert.equal(board.describeOwner(two.identity.userId), null);
});

test('a link that failed shows its code and when it retries', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const timing = { retry: 60_000, retryMax: 60_000 };
  const pair = await pairOfLimited(lib, hub, timing, 'offerer');
  const { failing, other } = pair;
  const board = await boardOf();
  failing.mesh.board = board;
  t.after(() => [failing, other].forEach((side) => side.mesh.stop()));
  online(hub, failing.app.deviceId, other.app.deviceId);
  failing.mesh.start();
  other.mesh.start();
  const remote = other.app.deviceId;
  await until(() => failing.mesh.cooldowns.has(remote), cycleOf(lib, 0));
  const failure = failing.mesh.failures.get(remote);
  assert.match(failure.code, /^E[A-Z]+$/);
  assert.equal(failure.until, failing.mesh.cooldowns.get(remote).until);
  const notice = board.state(`failed:${remote}`);
  assert.equal(notice.description.level, 'blocked');
  assert.equal(notice.description.code, failure.code);
  assert.equal(notice.until, failure.until);
  assert.equal(notice.canRetry, true);
  assert.equal(board.state(`mesh:${remote}`), null);
  assert.equal(board.summary.blocking, null);
  assert.equal(board.summary.notice, '');
});

test('a retry builds a fresh link and keeps the backoff', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const timing = { retry: 60_000, retryMax: 240_000 };
  const pair = await pairOfLimited(lib, hub, timing, 'offerer');
  const { failing, other, state } = pair;
  const board = await boardOf();
  failing.mesh.board = board;
  t.after(() => [failing, other].forEach((side) => side.mesh.stop()));
  online(hub, failing.app.deviceId, other.app.deviceId);
  const built = new Set();
  const remote = other.app.deviceId;
  failing.mesh.on('links', () => {
    const link = failing.mesh.links.get(remote);
    if (link) built.add(link);
  });
  failing.mesh.start();
  other.mesh.start();
  await until(() => failing.mesh.cooldowns.has(remote), cycleOf(lib, 0));
  assert.equal(built.size, 1);
  const refused = state.refused;
  const first = failing.mesh.cooldowns.get(remote);
  assert.equal(first.delay, 60_000);
  assert.equal(board.retry(`failed:${remote}`), true);
  await until(() => failing.mesh.links.has(remote));
  assert.deepEqual(failing.mesh.cooldowns.get(remote), first);
  assert.equal(board.state(`failed:${remote}`), null);
  const connecting = board.state(`connecting:${remote}`).description;
  assert.equal(connecting.label, 'Connecting…');
  await until(() => board.state(`failed:${remote}`)?.canRetry, cycleOf(lib, 0));
  assert.equal(built.size, 2);
  assert.equal(failing.mesh.cooldowns.get(remote).delay, 120_000);
  assert.ok(state.refused > refused);
  const again = failing.mesh.failures.get(remote);
  assert.match(again.code, /^E[A-Z]+$/);
  assert.equal(board.state(`failed:${remote}`).description.level, 'blocked');
  state.exhausted = false;
  assert.equal(board.retry(`failed:${remote}`), true);
  await until(
    () => linked(failing, other) && linked(other, failing),
    cycleOf(lib, 0),
  );
  assert.equal(built.size, 3);
  assert.equal(failing.mesh.cooldowns.has(remote), false);
  assert.equal(board.state(`failed:${remote}`), null);
  assert.equal(board.state(`connecting:${remote}`), null);
  assert.equal(failing.mesh.failures.has(remote), false);
  assert.equal(await failing.mesh.retry(remote), false);
});

test('a retry during an attempt changes nothing', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const timing = { retry: 150, retryMax: 150 };
  const pair = await pairOfLimited(lib, hub, timing, 'offerer');
  const { failing, other, state } = pair;
  const board = await boardOf();
  failing.mesh.board = board;
  t.after(() => [failing, other].forEach((side) => side.mesh.stop()));
  online(hub, failing.app.deviceId, other.app.deviceId);
  const remote = other.app.deviceId;
  failing.mesh.start();
  other.mesh.start();
  await until(() => failing.mesh.cooldowns.has(remote), cycleOf(lib, 0));
  const held = gate();
  const { sign } = failing.app.identity;
  failing.app.identity.sign = async (args) => {
    await held.promise;
    return sign(args);
  };
  state.exhausted = false;
  await until(() => failing.mesh.links.has(remote), cycleOf(lib, 150));
  const link = failing.mesh.links.get(remote);
  const cooldown = failing.mesh.cooldowns.get(remote);
  const failure = failing.mesh.failures.get(remote);
  assert.ok(failure);
  assert.equal(await failing.mesh.retry(remote), false);
  assert.equal(board.retry(`failed:${remote}`), false);
  await tick(50);
  assert.equal(failing.mesh.links.get(remote), link);
  assert.equal(failing.mesh.cooldowns.get(remote), cooldown);
  assert.equal(failing.mesh.failures.get(remote), failure);
  assert.equal(board.state(`failed:${remote}`), null);
  assert.ok(board.state(`connecting:${remote}`));
  held.release();
});

test('the retry time shows only while a retry will run', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const timing = { retry: 60_000, retryMax: 60_000 };
  const pair = await pairOfLimited(lib, hub, timing, 'offerer');
  const { failing, other } = pair;
  const board = await boardOf();
  failing.mesh.board = board;
  t.after(() => [failing, other].forEach((side) => side.mesh.stop()));
  online(hub, failing.app.deviceId, other.app.deviceId);
  failing.mesh.start();
  other.mesh.start();
  const remote = other.app.deviceId;
  const self = failing.app.deviceId;
  await until(() => failing.mesh.failures.has(remote), cycleOf(lib, 0));
  const { until: due } = failing.mesh.failures.get(remote);
  const name = `failed:${remote}`;
  assert.equal(board.state(name).until, due);
  const away = [{ peer: self, status: 'online' }];
  failing.mesh.update(away);
  assert.equal(board.state(name).until, 0);
  assert.equal(board.state(name).canRetry, true);
  const offline = { peer: remote, status: 'offline' };
  failing.mesh.update([...away, offline]);
  assert.equal(board.state(name).until, 0);
  failing.mesh.update([...away, { peer: remote, status: 'online' }]);
  assert.equal(board.state(name).until, due);
});

const heldOf = (side) => {
  const held = gate();
  const { sign } = side.app.identity;
  side.app.identity.sign = async (args) => {
    await held.promise;
    return sign(args);
  };
  return held;
};

test('a device shows that it connects until it links or fails', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const timing = { retry: 60_000, retryMax: 60_000 };
  const pair = await pairOfLimited(lib, hub, timing, 'answerer');
  const { failing, other, state } = pair;
  const board = await boardOf();
  failing.mesh.board = board;
  t.after(() => [failing, other].forEach((side) => side.mesh.stop()));
  online(hub, failing.app.deviceId, other.app.deviceId);
  failing.mesh.start();
  other.mesh.start();
  const remote = other.app.deviceId;
  await until(() => failing.mesh.failures.has(remote), cycleOf(lib, 0));
  assert.equal(board.state(`connecting:${remote}`), null);
  const held = heldOf(failing);
  assert.equal(board.retry(`failed:${remote}`), true);
  await until(() => failing.mesh.links.has(remote));
  const waiting = board.state(`connecting:${remote}`);
  assert.equal(waiting.description.label, 'Connecting…');
  assert.equal(waiting.canRetry, false);
  assert.equal(board.state(`failed:${remote}`), null);
  assert.equal(board.retry(`connecting:${remote}`), false);
  held.release();
  await until(
    () =>
      failing.mesh.failures.get(remote)?.code &&
      !board.state(`connecting:${remote}`),
    cycleOf(lib, 0),
  );
  assert.equal(board.state(`failed:${remote}`).description.level, 'blocked');
  assert.ok(state.refused >= 2);
  state.exhausted = false;
  const second = heldOf(failing);
  assert.equal(board.retry(`failed:${remote}`), true);
  await until(() => board.state(`connecting:${remote}`));
  second.release();
  await until(
    () => linked(failing, other) && linked(other, failing),
    cycleOf(lib, 0),
  );
  assert.equal(board.state(`connecting:${remote}`), null);
  assert.equal(board.state(`failed:${remote}`), null);
  assert.equal(failing.mesh.failures.has(remote), false);
});

const notesOn = (side) => side.mesh.notes();

test('the notes of a mesh say linked, without any secret', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const { one, two, boards } = await pairOnBoards(lib, hub, RETRY);
  t.after(() => [one, two].forEach((side) => side.mesh.stop()));
  assert.deepEqual(notesOn(one), []);
  online(hub, one.app.deviceId, two.app.deviceId);
  one.mesh.start();
  two.mesh.start();
  await until(() => linked(one, two) && linked(two, one));
  const found = notesOn(one);
  assert.equal(found.length, 1);
  const [note] = found;
  assert.equal(note.device, two.app.deviceId);
  assert.equal(note.state, 'linked');
  assert.equal(note.owner, two.identity.userId);
  const text = JSON.stringify(found);
  assert.equal(text.includes('exporter'), false);
  assert.equal(text.includes('credential'), false);
  const { describeTransport } = await import(
    `${STATIC}transport-protection.js`
  );
  const label = describeTransport(note.protection, { kind: 'mesh' }).label;
  assert.equal(label, boards[0].state(`mesh:${note.device}`).description.label);
  one.mesh.dropDevice(two.app.deviceId);
  assert.deepEqual(notesOn(one), []);
});

test('the notes of a mesh follow a failure and its retry', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const timing = { retry: 60_000, retryMax: 60_000 };
  const pair = await pairOfLimited(lib, hub, timing, 'answerer');
  const { failing, other } = pair;
  const board = await boardOf();
  failing.mesh.board = board;
  t.after(() => [failing, other].forEach((side) => side.mesh.stop()));
  online(hub, failing.app.deviceId, other.app.deviceId);
  failing.mesh.start();
  other.mesh.start();
  const remote = other.app.deviceId;
  await until(() => failing.mesh.failures.has(remote), cycleOf(lib, 0));
  const [failed] = notesOn(failing);
  assert.equal(failed.state, 'failed');
  assert.equal(failed.device, remote);
  assert.equal(failed.protection.endpoint.state, 'failed');
  assert.match(failed.protection.endpoint.code, /^E[A-Z]+$/);
  assert.equal(failed.until, failing.mesh.failures.get(remote).until);
  failing.mesh.update([{ peer: failing.app.deviceId, status: 'online' }]);
  assert.equal(notesOn(failing)[0].until, 0);
  const held = heldOf(failing);
  failing.mesh.update(hub.entries.slice());
  assert.equal(await failing.mesh.retry(remote), true);
  const [connecting] = notesOn(failing);
  assert.equal(connecting.state, 'connecting');
  assert.equal(connecting.protection, null);
  held.release();
});
