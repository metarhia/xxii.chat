'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const build = require('./fixtures/multi-device/account-build.js');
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
  const lib = await build.load();
  lib.records = await import(`${STATIC}identity-records.js`);
  lib.auth = await import(`${STATIC}auth.js`);
  lib.session = await import(`${STATIC}peer-session.js`);
  lib.credential = await import(`${STATIC}device-credential.js`);
  lib.rules = await import(`${STATIC}mesh-rules.js`);
  lib.service = await import(`${STATIC}identity.js`);
  lib.metacom = await import(`${STATIC}metacom.js`);
  lib.mesh = await import(`${STATIC}mesh.js`);
  lib.util = await import(`${STATIC}metautil.js`);
  return lib;
};

const coded = (code) => Object.assign(new Error(code), { code });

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

const directOf = (one, two) => {
  const [low, high] = [one.userId, two.userId].toSorted();
  return `direct:${low}_${high}`;
};

const GROUP = `chat:ordinary:${'g'.repeat(22)}`;

const keyOf = (lib, sign) =>
  crypto.subtle.importKey('raw', lib.canonical.unb64u(sign), 'Ed25519', true, [
    'verify',
  ]);

const signedOf = (lib, device) =>
  lib.records.signDescriptor(device.descriptor, device.keys.signPrivate);

const credentialOf = async (lib, user, label, scope, state = user.state()) => {
  const descriptor = await signedOf(lib, user.devices[label]);
  return lib.credential.createCredential({ descriptor, state, scope });
};

const peerOf = async (lib, user, label, audience, extra = {}) => {
  const { scope, ...rest } = extra;
  const device = user.devices[label];
  return {
    key: await keyOf(lib, device.descriptor.sign),
    fingerprint: PRINT,
    algorithm: 'Ed25519',
    credential: await credentialOf(lib, user, label, scope),
    audience: `rtc:${audience}`,
    binding: BINDING,
    role: 'initiator',
    ...rest,
  };
};

const statesOf =
  (...users) =>
  async ({ userId }) => {
    const found = users.find((user) => user.userId === userId);
    if (!found) throw coded('account/missing');
    return found.state();
  };

const verifierOf = (lib, me, remote, options = {}) => {
  const reports = [];
  const { scope, users = [], accounts = statesOf(...users) } = options;
  const { timeout, role = 'responder', roster = [] } = options;
  const local = { userId: me.userId, deviceId: me.deviceId };
  const admits = async (userId) => {
    const member = roster.includes(userId) ? { role: 'member' } : null;
    return lib.rules.admits(scope, local, userId, member);
  };
  const check = lib.credential.deviceCheck({ remote, scope, accounts, admits });
  const verifier = lib.session.createPeerVerifier({
    deviceId: me.deviceId,
    remote,
    role,
    check,
    timeout,
    report: (error) => reports.push(error.code ?? error.message),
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

const usersOf = async (lib) => {
  const ada = await build.createUser(lib, 'peer-ada');
  const bob = await build.createUser(lib, 'peer-bob');
  const eve = await build.createUser(lib, 'peer-eve');
  return { ada, bob, eve };
};

const pairOf = async (lib) => {
  const users = await usersOf(lib);
  const { ada, bob } = users;
  const me = { userId: bob.userId, deviceId: bob.devices.a.deviceId };
  const remote = ada.devices.a.deviceId;
  const scope = directOf(ada, bob);
  const options = { scope, users: [ada, bob] };
  const audience = me.deviceId;
  const peer = (extra = {}) =>
    peerOf(lib, ada, 'a', audience, { scope, ...extra });
  return { ...users, me, remote, scope, options, peer };
};

test('a verified peer becomes a principal of its session once', async () => {
  const lib = await load();
  const { ada, me, remote, scope, options, peer } = await pairOf(lib);
  const { verifier, judge } = verifierOf(lib, me, remote, options);
  assert.equal(await judge(await peer()), 'accepted');
  assert.equal(verifier.take(endpointOf(PRINT, { state: 'handshake' })), null);
  await judge(await peer());
  assert.equal(verifier.take(endpointOf(`sha-256:${'b'.repeat(64)}`)), null);
  await judge(await peer());
  const unverified = { peer: { fingerprint: PRINT, verified: false } };
  assert.equal(verifier.take(endpointOf(PRINT, unverified)), null);
  await judge(await peer());
  assert.equal(verifier.take(endpointOf(PRINT, { id: '' })), null);
  await judge(await peer());
  const principal = verifier.take(endpointOf());
  assert.deepEqual(principal, {
    userId: ada.userId,
    deviceId: remote,
    kind: 'full',
    admin: true,
    sessionId: 'S'.repeat(22),
    scope,
  });
  assert.ok(Object.isFrozen(principal));
  assert.equal(verifier.take(endpointOf()), null);
});

test('a key other than the descriptor key is refused', async () => {
  const lib = await load();
  const { eve, me, remote, options, peer } = await pairOf(lib);
  const { judge } = verifierOf(lib, me, remote, options);
  const key = await keyOf(lib, eve.devices.a.descriptor.sign);
  assert.equal(await judge(await peer({ key })), 'peer/key');
  assert.equal(await judge(await peer({ algorithm: 'ECDSA' })), 'peer/key');
});

test('a device other than the one asked for is refused', async () => {
  const lib = await load();
  const { eve, me, remote, scope, options } = await pairOf(lib);
  const { judge } = verifierOf(lib, me, remote, options);
  const other = await peerOf(lib, eve, 'a', me.deviceId, { scope });
  assert.equal(await judge(other), 'peer/device');
  const self = verifierOf(lib, me, me.deviceId, options);
  const own = await peerOf(lib, eve, 'a', me.deviceId, { scope });
  assert.equal(await self.judge(own), 'peer/self');
});

test('a hello to another audience or in a wrong role is refused', async () => {
  const lib = await load();
  const { ada, bob, eve, me, remote, options, peer } = await pairOf(lib);
  const { judge } = verifierOf(lib, me, remote, options);
  const audience = { audience: `rtc:${eve.devices.a.deviceId}` };
  assert.equal(await judge(await peer(audience)), 'auth/audience');
  assert.equal(await judge(await peer({ role: 'responder' })), 'peer/role');
  const reverse = { userId: ada.userId, deviceId: remote };
  const initiator = verifierOf(lib, reverse, me.deviceId, {
    ...options,
    role: 'initiator',
  });
  const asked = { role: 'responder', scope: options.scope };
  const wrong = await peerOf(lib, bob, 'a', remote, asked);
  assert.equal(await initiator.judge(wrong), 'auth/audience');
  const right = await peerOf(lib, bob, 'a', me.deviceId, asked);
  assert.equal(await initiator.judge(right), 'accepted');
});

test('an empty or malformed binding is refused', async () => {
  const lib = await load();
  const { me, remote, options, peer } = await pairOf(lib);
  const { judge } = verifierOf(lib, me, remote, options);
  const bindings = ['', 'dtls||x', 'dtls|a', 'tls|a|b', 'dtls|a|b|c', null];
  for (const binding of bindings) {
    assert.equal(await judge(await peer({ binding })), 'peer/binding');
  }
});

test('the credential names the scope of the link', async () => {
  const lib = await load();
  const { ada, bob, eve, me, remote, options, peer } = await pairOf(lib);
  const { judge } = verifierOf(lib, me, remote, options);
  assert.equal(await judge(await peer({ scope: GROUP })), 'peer/scope');
  const own = `account:${ada.userId}`;
  assert.equal(await judge(await peer({ scope: own })), 'peer/scope');
  const outside = directOf(bob, eve);
  const stranger = verifierOf(lib, me, remote, {
    scope: outside,
    users: [ada, bob, eve],
  });
  assert.equal(
    await stranger.judge(await peer({ scope: outside })),
    'peer/scope',
  );
  const mine = `account:${bob.userId}`;
  const other = verifierOf(lib, me, remote, { ...options, scope: mine });
  assert.equal(await other.judge(await peer({ scope: mine })), 'peer/scope');
  const group = { ...options, scope: GROUP };
  const unlisted = verifierOf(lib, me, remote, group);
  assert.equal(
    await unlisted.judge(await peer({ scope: GROUP })),
    'peer/scope',
  );
  const roster = [ada.userId];
  const listed = verifierOf(lib, me, remote, { ...group, roster });
  assert.equal(await listed.judge(await peer({ scope: GROUP })), 'accepted');
  for (const scope of ['', 'x'.repeat(257), null]) {
    const make = () =>
      lib.credential.createCredential({
        descriptor: {},
        state: ada.state(),
        scope,
      });
    assert.equal(codeOfSync(make), 'peer/scope');
  }
});

test('a device of the own account links under the account scope', async () => {
  const lib = await load();
  const { ada } = await usersOf(lib);
  await ada.add('b');
  const scope = `account:${ada.userId}`;
  const me = { userId: ada.userId, deviceId: ada.devices.a.deviceId };
  const remote = ada.devices.b.deviceId;
  const { verifier, judge } = verifierOf(lib, me, remote, {
    scope,
    users: [ada],
  });
  const peer = await peerOf(lib, ada, 'b', me.deviceId, { scope });
  assert.equal(await judge(peer), 'accepted');
  const principal = verifier.take(endpointOf());
  assert.equal(principal.admin, false);
  assert.equal(principal.scope, scope);
});

test('removed and storage devices are refused', async () => {
  const lib = await load();
  const { ada, bob, me, scope } = await pairOf(lib);
  await ada.add('s', 'storage');
  await ada.add('r');
  const before = ada.state();
  await ada.remove('r');
  const options = { scope, users: [ada, bob] };
  const storage = verifierOf(lib, me, ada.devices.s.deviceId, options);
  const stored = await peerOf(lib, ada, 's', me.deviceId, { scope });
  assert.equal(await storage.judge(stored), 'peer/kind');
  const removed = verifierOf(lib, me, ada.devices.r.deviceId, options);
  const descriptor = await signedOf(lib, ada.devices.r);
  const old = lib.credential.createCredential({
    descriptor,
    state: before,
    scope,
  });
  const peer = await peerOf(lib, ada, 'r', me.deviceId, { scope });
  assert.equal(
    await removed.judge({ ...peer, credential: old }),
    'auth/revoked',
  );
});

test('an account this device can not check is refused', async () => {
  const lib = await load();
  const { ada, bob, me, remote, scope, peer } = await pairOf(lib);
  const unknown = verifierOf(lib, me, remote, { scope, users: [bob] });
  assert.equal(await unknown.judge(await peer()), 'account/missing');
  const before = ada.state();
  await ada.add('b');
  const behind = verifierOf(lib, me, remote, {
    scope,
    accounts: async () => before,
  });
  assert.equal(await behind.judge(await peer()), 'account/behind');
  const forked = { ...ada.state(), head: 'e'.repeat(64) };
  const fork = verifierOf(lib, me, remote, {
    scope,
    accounts: async () => forked,
  });
  assert.equal(await fork.judge(await peer()), 'account/fork');
  const other = verifierOf(lib, me, remote, {
    scope,
    accounts: async () => bob.state(),
  });
  assert.equal(await other.judge(await peer()), 'peer/user');
  const newer = verifierOf(lib, me, remote, { scope, users: [ada] });
  const old = await credentialOf(lib, ada, 'a', scope, before);
  const given = await peer();
  const late = { ...given, credential: old };
  assert.equal(await newer.judge(late), 'accepted');
});

test('a hanging check times out within the session deadline', async () => {
  const lib = await load();
  const { ada, me, remote, scope, peer } = await pairOf(lib);
  const held = gate();
  const ctx = verifierOf(lib, me, remote, {
    scope,
    accounts: () => held.promise,
    timeout: 40,
  });
  assert.equal(await ctx.judge(await peer()), 'peer/timeout');
  held.release(ada.state());
  await tick(20);
  assert.equal(ctx.verifier.take(endpointOf()), null);
  assert.ok(lib.session.VERIFY_MS < 10000);
});

test('a reset during verification discards its result', async () => {
  const lib = await load();
  const { ada, me, remote, scope, peer } = await pairOf(lib);
  const held = gate();
  let asked = false;
  const ctx = verifierOf(lib, me, remote, {
    scope,
    accounts: () => {
      asked = true;
      return held.promise;
    },
  });
  const running = ctx.verifier.verify(await peer());
  await until(() => asked);
  ctx.verifier.reset();
  held.release(ada.state());
  assert.equal(await running, false);
  assert.equal(ctx.verifier.take(endpointOf()), null);
  assert.deepEqual(ctx.reports, []);
});

test('a later refusal withdraws an earlier acceptance', async () => {
  const lib = await load();
  const { me, remote, options, peer } = await pairOf(lib);
  const { verifier, judge } = verifierOf(lib, me, remote, options);
  assert.equal(await judge(await peer()), 'accepted');
  assert.equal(await judge(await peer({ binding: '' })), 'peer/binding');
  assert.equal(verifier.take(endpointOf()), null);
});

test('oversized or malformed credentials are refused unread', async () => {
  const lib = await load();
  const { me, remote, scope, options, peer } = await pairOf(lib);
  const given = await peer();
  const { credential } = given;
  const pad = 'x'.repeat(lib.credential.CREDENTIAL_MAX_BYTES);
  const cases = [
    [{ ...credential, v: 1 }, 'peer/credential'],
    [{ ...credential, extra: 1 }, 'peer/credential'],
    [{ ...credential, seq: '1' }, 'auth/position'],
    [{ ...credential, seq: 0 }, 'auth/position'],
    [{ ...credential, head: 'x' }, 'auth/head'],
    [{ ...credential, userId: 'x' }, 'auth/user'],
    [{ ...credential, scope: 'x' }, 'peer/scope'],
    [{ ...credential, descriptor: 'x' }, 'auth/descriptor'],
    ['credential', 'peer/credential'],
    [null, 'peer/credential'],
  ];
  for (const [value, code] of cases) {
    let asked = 0;
    const ctx = verifierOf(lib, me, remote, {
      scope,
      accounts: async () => {
        asked++;
        return null;
      },
    });
    assert.equal(await ctx.judge({ ...given, credential: value }), code);
    assert.equal(asked, 0);
  }
  const ctx = verifierOf(lib, me, remote, options);
  const large = {
    ...credential,
    descriptor: { ...credential.descriptor, pad },
  };
  assert.notEqual(await ctx.judge({ ...given, credential: large }), 'accepted');
  assert.equal(
    lib.credential.CREDENTIAL_MAX_BYTES,
    lib.auth.RESPONSE_MAX_BYTES,
  );
  const read = lib.credential.readCredential(credential);
  assert.deepEqual(Object.keys(read).sort(), [
    'descriptor',
    'head',
    'scope',
    'seq',
    'userId',
    'v',
  ]);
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
  const { descriptor } = await service.api.identity();
  const key = unb64u(descriptor.sign);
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
  assert.ok(SIGN_BURST >= lib.mesh.LINK_LIMIT);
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
  const unavailable = lib.service.createIdentityService({
    createEnv: () => {
      const error = new Error('identity/unavailable');
      error.code = 'identity/unavailable';
      throw error;
    },
  });
  const sign = unavailable.api.sign({ data });
  assert.equal(await codeOf(sign), 'identity/unavailable');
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

const shares = (lib, hub, scope, userId) => {
  const found = lib.rules.meshScope(scope);
  if (found === null) return false;
  if (found.users !== null) return found.users.includes(userId);
  return hub.groups.get(scope)?.has(userId) ?? false;
};

const hubOf = (lib) => {
  const hub = {
    meshes: new Map(),
    raw: new Map(),
    devices: new Map(),
    users: new Map(),
    groups: new Map(),
    rosters: new Map(),
    presences: new Set(),
    sent: [],
    rewrite: (message) => message,
  };
  hub.list = (scope, userId) => {
    if (!shares(lib, hub, scope, userId)) throw coded('presence/scope');
    const found = [...hub.devices.values()].filter(
      (entry) =>
        entry.status !== 'offline' && shares(lib, hub, scope, entry.userId),
    );
    return { devices: found, next: '' };
  };
  hub.send = (from, userId, { scope, to, data }) => {
    const target = hub.devices.get(to);
    const isShared =
      shares(lib, hub, scope, userId) &&
      target !== undefined &&
      shares(lib, hub, scope, target.userId);
    if (!isShared) throw coded('signal/scope');
    if (target.status === 'offline') throw coded('signal/offline');
    const changed = data.protocol === 'metacom:rtc' ? hub.rewrite(data) : data;
    if (!changed) return true;
    const kind = data.kind ?? data.description?.type ?? 'candidate';
    hub.sent.push({ scope, from, to, kind, code: data.code });
    queueMicrotask(() => {
      const listener = hub.raw.get(to);
      if (listener) return void listener(changed);
      hub.meshes.get(to)?.receive({ scope, from, userId, data: changed });
    });
    return true;
  };
  hub.changed = () => {
    const scopes = new Set(hub.groups.keys());
    const users = [...hub.users.values()];
    for (const one of users) {
      scopes.add(`account:${one.userId}`);
      for (const two of users) {
        if (one.userId < two.userId) scopes.add(directOf(one, two));
      }
    }
    for (const presence of hub.presences) {
      for (const scope of scopes) presence.emit('changed', { scope });
    }
  };
  return hub;
};

const deviceOf = async (lib, hub, user, label = 'a') => {
  const known = user.devices[label];
  const device = known === undefined ? await user.add(label) : known;
  hub.users.set(user.userId, user);
  const descriptor = await signedOf(lib, device);
  const { b64u, unb64u } = lib.canonical;
  const { deviceId } = device;
  const calls = { credential: 0, sign: 0, accounts: 0 };
  const identity = {
    identity: async () => ({ userId: user.userId, deviceId }),
    credential: async ({ scope }) => {
      calls.credential++;
      const state = user.state();
      return lib.credential.createCredential({ descriptor, state, scope });
    },
    sign: async ({ data }) => {
      calls.sign++;
      const { signPrivate } = device.keys;
      const signature = await lib.suite.signBytes(signPrivate, unb64u(data));
      return { signature: b64u(signature) };
    },
  };
  const { Emitter } = lib.util;
  const send = async (args) => hub.send(deviceId, user.userId, args);
  const signal = Object.assign(new Emitter(), { send });
  const list = async ({ scope }) => hub.list(scope, user.userId);
  const announce = async () => true;
  const presence = Object.assign(new Emitter(), { announce, list });
  hub.presences.add(presence);
  const state = async ({ userId }) => {
    calls.accounts++;
    const found = hub.users.get(userId);
    if (!found) throw coded('account/missing');
    return found.state();
  };
  const accounts = { state };
  const member = async ({ chat, userId }) => {
    const roster = hub.rosters.get(chat) ?? hub.groups.get(chat);
    return roster?.has(userId) ? { role: 'member', since: 1 } : null;
  };
  const chat = { member };
  const api = { presence, signal, accounts, chat };
  const app = {
    deviceId,
    identity,
    connected: true,
    username: 'test',
    api,
    metacom: { load: async () => {}, api },
  };
  const entry = { peer: deviceId, userId: user.userId, nick: label };
  return { app, user, calls, entry: { ...entry, status: 'offline' } };
};

const meshOf = (lib, hub, device, options) => {
  const mesh = new lib.mesh.Mesh(device.app, options);
  const errors = [];
  const events = [];
  mesh.on('error', (error) => errors.push(error.code ?? error.message));
  mesh.on('pairing', (message) => events.push(message));
  mesh.on('sync', (message) => events.push(message));
  hub.meshes.set(device.app.deviceId, mesh);
  hub.devices.set(device.app.deviceId, device.entry);
  return { mesh, errors, events, ...device };
};

const online = (hub, ...sides) => {
  for (const side of sides) side.entry.status = 'online';
  hub.changed();
};

const ordered = (one, two) =>
  one.app.deviceId < two.app.deviceId ? [one, two] : [two, one];

const linked = (side, other) => {
  const link = side.mesh.links.get(other.app.deviceId);
  return link?.connected === true && link.principal !== null;
};

const ownPair = async (lib, hub, timing) => {
  const user = await build.createUser(lib, 'mesh-own');
  const one = meshOf(lib, hub, await deviceOf(lib, hub, user, 'a'), timing);
  const two = meshOf(lib, hub, await deviceOf(lib, hub, user, 'b'), timing);
  return { user, one, two };
};

const start = (...sides) => {
  for (const side of sides) side.mesh.start();
};

const stop = (...sides) => {
  for (const side of sides) side.mesh.stop();
};

test('two devices of an account link and learn each other', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const { user, one, two } = await ownPair(lib, hub);
  t.after(() => stop(one, two));
  online(hub, one, two);
  start(one, two);
  await until(() => linked(one, two) && linked(two, one));
  const [answerer, offerer] = ordered(one, two);
  const left = answerer.mesh.links.get(offerer.app.deviceId);
  const right = offerer.mesh.links.get(answerer.app.deviceId);
  const scope = `account:${user.userId}`;
  assert.equal(left.role, 'answerer');
  assert.equal(left.scope, scope);
  assert.equal(right.reason, 'account');
  assert.equal(left.principal.deviceId, offerer.app.deviceId);
  assert.equal(left.principal.userId, user.userId);
  assert.equal(left.principal.scope, scope);
  assert.equal(right.principal.deviceId, answerer.app.deviceId);
  assert.equal(left.principal.sessionId, right.principal.sessionId);
  assert.equal(answerer.calls.sign, 1);
  assert.equal(offerer.calls.sign, 1);
  assert.deepEqual(
    hub.sent.filter((entry) => entry.kind === 'knock').length <= 1,
    true,
  );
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

const peoplePair = async (lib, hub, timing) => {
  const ada = await build.createUser(lib, 'mesh-ada');
  const bob = await build.createUser(lib, 'mesh-bob');
  const one = meshOf(lib, hub, await deviceOf(lib, hub, ada), timing);
  const two = meshOf(lib, hub, await deviceOf(lib, hub, bob), timing);
  return { ada, bob, one, two, scope: directOf(ada, bob) };
};

const open = (side, scope) => {
  side.mesh.acceptScopes('direct', [scope]);
  side.mesh.focus({ screen: [scope] });
};

test('a person in presence without a chat is never linked', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const { one, two } = await peoplePair(lib, hub);
  t.after(() => stop(one, two));
  online(hub, one, two);
  start(one, two);
  await tick(200);
  assert.equal(one.mesh.links.size + two.mesh.links.size, 0);
  assert.deepEqual(hub.sent, []);
  assert.equal(one.calls.credential + two.calls.credential, 0);
});

test('a direct chat on both screens links under its scope', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const { one, two, scope } = await peoplePair(lib, hub);
  t.after(() => stop(one, two));
  online(hub, one, two);
  open(one, scope);
  open(two, scope);
  start(one, two);
  await until(() => linked(one, two) && linked(two, one));
  const [lower, higher] = ordered(one, two);
  const link = lower.mesh.links.get(higher.app.deviceId);
  assert.equal(link.scope, scope);
  assert.equal(link.reason, 'direct');
  assert.equal(link.principal.scope, scope);
  const offers = hub.sent.filter((entry) => entry.kind === 'offer');
  assert.ok(offers.every((entry) => entry.from === higher.app.deviceId));
  assert.ok(offers.every((entry) => entry.scope === scope));
  const [reached] = lower.mesh.reachable();
  assert.equal(reached.userId, higher.user.userId);
  const device = lower.app.deviceId;
  const stranger = higher.mesh.syncOut({ device: 'x'.repeat(22), text: 'x' });
  assert.equal(stranger, false);
  assert.equal(higher.mesh.syncOut({ device, text: 'y' }), true);
  await until(() => lower.events.length === 1);
  assert.deepEqual(lower.events[0], { from: higher.app.deviceId, text: 'y' });
  const pairing = { device, kind: 'offer', id: 'p1', text: 'z' };
  assert.equal(higher.mesh.pairingOut(pairing), false);
  lower.mesh.acceptScopes('direct', []);
  assert.equal(lower.mesh.links.size, 0);
});

test('a direct link carries every chat while the node is away', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const { one, two, scope } = await peoplePair(lib, hub);
  t.after(() => stop(one, two));
  online(hub, one, two);
  open(one, scope);
  open(two, scope);
  start(one, two);
  await until(() => linked(one, two) && linked(two, one));
  const sent = hub.sent.length;
  one.app.connected = false;
  two.app.connected = false;
  const group = JSON.stringify({ t: 'offer', chat: GROUP });
  const device = two.app.deviceId;
  assert.equal(one.mesh.syncOut({ device, text: group }), true);
  const back = { device: one.app.deviceId, text: 'direct' };
  assert.equal(two.mesh.syncOut(back), true);
  await until(() => one.events.length === 1 && two.events.length === 1);
  assert.deepEqual(two.events, [{ from: one.app.deviceId, text: group }]);
  assert.deepEqual(one.events, [{ from: two.app.deviceId, text: 'direct' }]);
  assert.equal(hub.sent.length, sent);
});

test('an accepted direct chat links when the tab names none', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const { one, two, scope } = await peoplePair(lib, hub);
  t.after(() => stop(one, two));
  online(hub, one, two);
  for (const side of [one, two]) {
    side.mesh.focus({ screen: [], recent: [] });
    side.mesh.acceptScopes('direct', [scope]);
  }
  start(one, two);
  await until(() => linked(one, two) && linked(two, one));
  assert.equal(one.mesh.links.get(two.app.deviceId).reason, 'direct');
});

test('a scope the node refused is listed again', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const { one, two, scope } = await peoplePair(lib, hub, { sweep: 20 });
  t.after(() => stop(one, two));
  const list = hub.list;
  let refused = 0;
  hub.list = (asked, userId) => {
    if (asked !== scope || refused === 2) return list(asked, userId);
    refused++;
    throw coded('presence/scope');
  };
  online(hub, one, two);
  open(one, scope);
  open(two, scope);
  start(one, two);
  await until(() => linked(one, two) && linked(two, one));
  assert.equal(refused, 2);
});

test('a signal for a refused scope lists it again', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const { bob, one, two, scope } = await peoplePair(lib, hub);
  t.after(() => stop(one, two));
  const list = hub.list;
  let refused = 0;
  hub.list = (asked, userId) => {
    const isFirst = asked === scope && userId === bob.userId && refused === 0;
    if (!isFirst) return list(asked, userId);
    refused++;
    throw coded('presence/scope');
  };
  online(hub, one, two);
  open(one, scope);
  open(two, scope);
  start(one, two);
  await until(() => linked(one, two) && linked(two, one));
  await until(() => two.mesh.peers.has(one.app.deviceId));
  assert.equal(refused, 1);
});

test('a link changes its reason instead of closing', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const { ada, bob, one, two, scope } = await peoplePair(lib, hub);
  t.after(() => stop(one, two));
  hub.groups.set(GROUP, new Set([ada.userId, bob.userId]));
  online(hub, one, two);
  for (const side of [one, two]) {
    side.mesh.acceptScopes('direct', [scope]);
    side.mesh.acceptScopes('group', [GROUP]);
    side.mesh.focus({ screen: [scope, GROUP] });
  }
  start(one, two);
  await until(() => linked(one, two) && linked(two, one));
  const link = one.mesh.links.get(two.app.deviceId);
  assert.equal(link.reason, 'direct');
  const offers = hub.sent.filter((entry) => entry.kind === 'offer').length;
  for (const side of [one, two]) {
    side.mesh.focus({ screen: [GROUP], recent: [] });
    side.mesh.acceptScopes('direct', []);
  }
  assert.equal(link.reason, 'group');
  assert.equal(link.scope, GROUP);
  assert.equal(one.mesh.links.get(two.app.deviceId), link);
  assert.ok(linked(one, two) && linked(two, one));
  const after = hub.sent.filter((entry) => entry.kind === 'offer').length;
  assert.equal(after, offers);
});

test('a link that drops opens again through the node', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const { one, two } = await ownPair(lib, hub);
  t.after(() => stop(one, two));
  online(hub, one, two);
  start(one, two);
  await until(() => linked(one, two) && linked(two, one));
  const [lower, higher] = ordered(one, two);
  const dropped = higher.mesh.links.get(lower.app.deviceId);
  dropped.close();
  assert.notEqual(higher.mesh.links.get(lower.app.deviceId), dropped);
  await until(() => {
    const fresh = higher.mesh.links.get(lower.app.deviceId);
    return fresh !== dropped && linked(higher, lower) && linked(lower, higher);
  });
});

test('a device that refuses a scope says so with a code', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const { one, two, scope } = await peoplePair(lib, hub);
  t.after(() => stop(one, two));
  online(hub, one, two);
  const [lower, higher] = ordered(one, two);
  open(lower, scope);
  open(higher, scope);
  higher.mesh.acceptScopes('direct', []);
  start(one, two);
  await until(() => hub.sent.some((entry) => entry.kind === 'refuse'));
  await tick(200);
  const refusals = hub.sent.filter((entry) => entry.kind === 'refuse');
  assert.equal(refusals.length, 1);
  assert.equal(refusals[0].code, 'mesh/scope');
  assert.equal(refusals[0].from, higher.app.deviceId);
  assert.equal(hub.sent.length, 2);
  assert.equal(lower.mesh.links.size + higher.mesh.links.size, 0);
  lower.mesh.focus({ screen: [scope] });
  await tick(100);
  assert.equal(hub.sent.length, 2);
});

test('an offer for a chat not accepted is refused', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const { one, two, scope } = await peoplePair(lib, hub);
  t.after(() => stop(one, two));
  online(hub, one, two);
  const [lower, higher] = ordered(one, two);
  open(higher, scope);
  start(one, two);
  await until(() => hub.sent.some((entry) => entry.kind === 'refuse'));
  await tick(100);
  const [refusal] = hub.sent.filter((entry) => entry.kind === 'refuse');
  assert.equal(refusal.from, lower.app.deviceId);
  assert.equal(refusal.code, 'mesh/scope');
  assert.equal(lower.mesh.links.size, 0);
  assert.equal(higher.mesh.links.size, 0);
  assert.equal(lower.calls.credential + lower.calls.sign, 0);
});

test('a device whose account can not be checked is refused', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const { bob, one, two, scope } = await peoplePair(lib, hub);
  t.after(() => stop(one, two));
  online(hub, one, two);
  open(one, scope);
  open(two, scope);
  const { state } = one.app.api.accounts;
  one.app.api.accounts.state = async (args) => {
    if (args.userId === bob.userId) throw coded('account/missing');
    return state(args);
  };
  start(one, two);
  await until(() => one.errors.includes('account/missing'));
  await tick(100);
  assert.ok(!linked(one, two) && !linked(two, one));
  assert.deepEqual([...one.events, ...two.events], []);
});

test('a group on the screen links one device of a member', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const { ada, bob, one, two } = await peoplePair(lib, hub);
  t.after(() => stop(one, two));
  hub.groups.set(GROUP, new Set([ada.userId, bob.userId]));
  online(hub, one, two);
  for (const side of [one, two]) {
    side.mesh.acceptScopes('group', [GROUP]);
    side.mesh.focus({ screen: [GROUP] });
  }
  start(one, two);
  await until(() => linked(one, two) && linked(two, one));
  const link = one.mesh.links.get(two.app.deviceId);
  assert.equal(link.scope, GROUP);
  assert.equal(link.reason, 'group');
});

test('a group links no account the roster does not name', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const { ada, bob, one, two } = await peoplePair(lib, hub);
  t.after(() => stop(one, two));
  hub.groups.set(GROUP, new Set([ada.userId, bob.userId]));
  hub.rosters.set(GROUP, new Set([ada.userId]));
  online(hub, one, two);
  for (const side of [one, two]) {
    side.mesh.acceptScopes('group', [GROUP]);
    side.mesh.focus({ screen: [GROUP] });
  }
  start(one, two);
  await until(() => hub.sent.some((entry) => entry.kind === 'refuse'));
  await tick(100);
  const refusals = hub.sent.filter((entry) => entry.kind === 'refuse');
  assert.ok(refusals.every((entry) => entry.from === one.app.deviceId));
  assert.ok(refusals.every((entry) => entry.code === 'mesh/scope'));
  assert.equal(one.mesh.plan.size, 0);
  assert.ok(!linked(one, two) && !linked(two, one));
  const local = { userId: ada.userId };
  const check = lib.credential.deviceCheck({
    remote: two.app.deviceId,
    scope: GROUP,
    accounts: one.app.api.accounts.state,
    admits: async (userId) => {
      const member = await one.mesh.memberOf(GROUP, userId);
      return lib.rules.admits(GROUP, local, userId, member);
    },
  });
  const peer = await peerOf(lib, bob, 'a', one.app.deviceId, { scope: GROUP });
  const key = bob.devices.a.descriptor.sign;
  await assert.rejects(check(peer, key), { code: 'peer/scope' });
  hub.rosters.set(GROUP, new Set([ada.userId, bob.userId]));
  assert.equal((await check(peer, key)).userId, bob.userId);
});

test('a group asked on demand links and closes when idle', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const { ada, bob, one, two } = await peoplePair(lib, hub, {
    idle: 150,
    sweep: 20,
  });
  t.after(() => stop(one, two));
  hub.groups.set(GROUP, new Set([ada.userId, bob.userId]));
  online(hub, one, two);
  for (const side of [one, two]) side.mesh.acceptScopes('group', [GROUP]);
  start(one, two);
  await tick(50);
  assert.equal(one.mesh.links.size + two.mesh.links.size, 0);
  assert.equal(one.mesh.reach(GROUP), true);
  assert.equal(one.mesh.reach(`chat:closed:${'Q'.repeat(22)}`), false);
  await until(() => linked(one, two) && linked(two, one));
  assert.equal(one.mesh.links.get(two.app.deviceId).reason, 'demand');
  assert.equal(two.mesh.links.get(one.app.deviceId).reason, 'demand');
  one.app.connected = false;
  two.app.connected = false;
  await tick(400);
  assert.ok(linked(one, two) && linked(two, one));
  one.app.connected = true;
  two.app.connected = true;
  await until(() => one.mesh.links.size + two.mesh.links.size === 0, 2000);
});

test('no link opens while the node is away', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const { one, two } = await ownPair(lib, hub);
  t.after(() => stop(one, two));
  online(hub, one, two);
  one.app.connected = false;
  two.app.connected = false;
  start(one, two);
  await tick(150);
  assert.equal(one.mesh.links.size + two.mesh.links.size, 0);
  assert.deepEqual(hub.sent, []);
  one.app.connected = true;
  two.app.connected = true;
  one.mesh.serverChanged();
  two.mesh.serverChanged();
  await until(() => linked(one, two) && linked(two, one));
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

const holdAccounts = (side) => {
  const held = gate();
  const state = { asked: false, slow: true };
  const { state: read } = side.app.api.accounts;
  side.app.api.accounts.state = async (args) => {
    state.asked = true;
    if (state.slow) await held.promise;
    return read(args);
  };
  return { held, state };
};

test('early calls are refused and the session then establishes', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const { one, two } = await ownPair(lib, hub);
  t.after(() => stop(one, two));
  const [answerer, offerer] = ordered(one, two);
  const { held, state } = holdAccounts(answerer);
  online(hub, one, two);
  start(one, two);
  await until(() => state.asked);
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

const strangerOf = async (lib, hub, target, options) => {
  const { user, label, scope, policy } = options;
  const known = user.devices[label];
  const device = known === undefined ? await user.add(label) : known;
  const localId = device.deviceId;
  const deliver = (data) =>
    hub.meshes.get(target)?.receive({
      scope,
      from: localId,
      userId: user.userId,
      data,
    });
  const signaling = {
    send: async (data) => void queueMicrotask(() => deliver(data)),
    subscribe: (listener) => {
      hub.raw.set(localId, listener);
      return () => hub.raw.delete(localId);
    },
    close: () => {},
  };
  const rtc = {
    localId,
    peerId: target,
    role: 'offerer',
    signaling,
    configuration: { iceServers: [] },
  };
  const settings = { transport: 'webrtc', rtc, reconnectTimeout: 50 };
  if (policy) settings.protection = policy;
  const client = lib.metacom.Metacom.create(target, settings);
  const seen = { open: 0, errors: [] };
  client.on('open', () => seen.open++);
  client.on('error', (error) => seen.errors.push(error.code));
  const entry = { peer: localId, userId: user.userId, status: 'online' };
  hub.devices.set(localId, entry);
  return { client, seen, localId };
};

const higherOf = async (user, target) => {
  for (const label of ['x', 'y', 'z', 'w', 'v', 'u']) {
    const device = await user.add(label);
    if (device.deviceId > target) return label;
  }
  throw new Error('test/no-device');
};

test('a device outside every scope reaches no mesh unit', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const { user, one } = await ownPair(lib, hub);
  t.after(() => stop(one));
  const target = one.app.deviceId;
  const scope = `account:${user.userId}`;
  const intruder = await build.createUser(lib, 'mesh-intruder');
  const label = await higherOf(intruder, target);
  const options = { user: intruder, label, scope };
  const stranger = await strangerOf(lib, hub, target, options);
  t.after(() => stranger.client.close());
  online(hub, one);
  start(one);
  stranger.client.open().catch(() => {});
  await tick(200);
  assert.equal(one.mesh.links.has(stranger.localId), false);
  assert.equal(stranger.seen.open, 0);
  assert.deepEqual(one.events, []);
  assert.equal(one.calls.sign + one.calls.credential, 0);
});

test('a device claiming another device id is refused', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const { bob, one, scope } = await peoplePair(lib, hub);
  t.after(() => stop(one));
  open(one, scope);
  const target = one.app.deviceId;
  const forged = await deviceOf(lib, hub, bob, 'f');
  const label = await higherOf(bob, target);
  const { handshakeIdentity } = lib.credential;
  const policy = {
    session: 'required',
    identity: handshakeIdentity(forged.app.identity, scope),
    verify: () => true,
  };
  const options = { user: bob, label, scope, policy };
  const stranger = await strangerOf(lib, hub, target, options);
  t.after(() => stranger.client.close());
  online(hub, one);
  start(one);
  stranger.client.open().catch(() => {});
  await until(() => one.errors.includes('peer/device'));
  await tick(300);
  assert.equal(one.mesh.links.has(stranger.localId), false);
  assert.equal(stranger.seen.open, 0);
  assert.equal(forged.calls.sign, 1);
  const cooldown = one.mesh.cooldowns.get(stranger.localId);
  assert.equal(cooldown.delay, lib.mesh.RETRY_MS);
});

const RETRY = { retry: 100, retryMax: 400 };

const cycleOf = (lib, delay) =>
  delay +
  lib.mesh.HANDSHAKE_MS.answerer +
  lib.metacom.RECONNECT_TIMEOUT_MS +
  3000;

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

const limit = (side) => {
  const state = { exhausted: true, refused: 0 };
  const { sign } = side.app.identity;
  side.app.identity.sign = async (args) => {
    if (!state.exhausted) return sign(args);
    state.refused++;
    throw coded('identity/rate');
  };
  return state;
};

const pairOfLimited = async (lib, hub, timing, role) => {
  const { user, one, two } = await ownPair(lib, hub, timing);
  const [answerer, offerer] = ordered(one, two);
  const [failing, other] =
    role === 'answerer' ? [answerer, offerer] : [offerer, answerer];
  const state = limit(failing);
  return { failing, other, state, scope: `account:${user.userId}` };
};

test('an exhausted signer fails a link, back after cooldown', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const pair = await pairOfLimited(lib, hub, RETRY, 'offerer');
  const { failing, other, state } = pair;
  t.after(() => stop(failing, other));
  online(hub, failing, other);
  start(failing, other);
  const remote = other.app.deviceId;
  await until(() => failing.mesh.cooldowns.has(remote), cycleOf(lib, 0));
  assert.equal(failing.mesh.links.has(remote), false);
  assert.equal(failing.mesh.cooldowns.get(remote).delay, RETRY.retry);
  assert.ok(state.refused >= 1);
  state.exhausted = false;
  await until(
    () => linked(failing, other) && linked(other, failing),
    cycleOf(lib, RETRY.retry),
  );
  assert.equal(failing.mesh.cooldowns.has(remote), false);
  assert.equal(other.mesh.cooldowns.has(failing.app.deviceId), false);
});

test('a late verification cools down, then a new handshake runs', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const timing = { ...RETRY, verify: 60 };
  const { one, two } = await ownPair(lib, hub, timing);
  t.after(() => stop(one, two));
  const [answerer, offerer] = ordered(one, two);
  const { held, state } = holdAccounts(answerer);
  online(hub, one, two);
  start(one, two);
  const remote = offerer.app.deviceId;
  await until(() => answerer.mesh.cooldowns.has(remote), cycleOf(lib, 0));
  assert.ok(answerer.errors.includes('peer/timeout'));
  assert.equal(answerer.mesh.links.has(remote), false);
  const signed = offerer.calls.sign;
  state.slow = false;
  held.release();
  await until(
    () => linked(answerer, offerer) && linked(offerer, answerer),
    cycleOf(lib, RETRY.retry),
  );
  assert.ok(offerer.calls.sign > signed);
  assert.equal(answerer.mesh.cooldowns.has(remote), false);
});

test('a cooldown ends when its timer fires, the clock behind', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const timing = { retry: 200, retryMax: 800 };
  const pair = await pairOfLimited(lib, hub, timing, 'offerer');
  const { failing, other, state } = pair;
  t.after(() => stop(failing, other));
  online(hub, failing, other);
  start(failing, other);
  const remote = other.app.deviceId;
  await until(() => failing.mesh.cooldowns.has(remote), cycleOf(lib, 0));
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

test('delays double after each failure and stop at the cap', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const timing = { retry: 300, retryMax: 1200 };
  const pair = await pairOfLimited(lib, hub, timing, 'offerer');
  const { failing, other } = pair;
  t.after(() => stop(failing, other));
  online(hub, failing, other);
  start(failing, other);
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

const strayOf = (source, target) => ({
  protocol: 'metacom:rtc',
  version: 1,
  source,
  target,
  generation: crypto.randomUUID(),
  description: { type: 'offer', sdp: 'v=0' },
});

test('no link is built inside the cooldown', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const timing = { retry: 60_000, retryMax: 60_000 };
  const pair = await pairOfLimited(lib, hub, timing, 'answerer');
  const { failing, other, state, scope } = pair;
  t.after(() => stop(failing, other));
  online(hub, failing, other);
  start(failing, other);
  const remote = other.app.deviceId;
  const self = failing.app.deviceId;
  await until(() => failing.mesh.cooldowns.has(remote), cycleOf(lib, 0));
  other.mesh.stop();
  await tick(50);
  const refused = state.refused;
  state.exhausted = false;
  const userId = other.user.userId;
  const data = strayOf(remote, self);
  const message = { scope, from: remote, userId, data };
  assert.equal(failing.mesh.receive(message), true);
  await tick(200);
  assert.equal(failing.mesh.links.has(remote), false);
  assert.equal(state.refused, refused);
  assert.equal(failing.mesh.cooldowns.get(remote).delay, timing.retry);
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
  const { one, two } = await ownPair(lib, hub);
  t.after(() => stop(one, two));
  rewriteSdp(hub, change);
  online(hub, one, two);
  start(one, two);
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
  const hub = hubOf(lib);
  const { one, two } = await ownPair(lib, hub);
  t.after(() => stop(one, two));
  one.app.identity.credential = async () => {
    throw coded('identity/off');
  };
  online(hub, one, two);
  start(one, two);
  await tick(400);
  assert.ok(!linked(one, two) && !linked(two, one));
  assert.equal(one.calls.sign, 0);
});

const rawPairOf = async (lib, t, policies) => {
  const hub = { peers: new Map() };
  const { Metacom, MetacomPeer } = lib.metacom;
  const ids = [crypto.randomBytes(32), crypto.randomBytes(32)];
  const [host, guest] = ids.map((bytes) => bytes.toString('hex'));
  const signaling = (localId) => ({
    send: async (message) => {
      queueMicrotask(() => hub.peers.get(message.target)?.(message));
    },
    subscribe: (listener) => {
      hub.peers.set(localId, listener);
      return () => hub.peers.delete(localId);
    },
    close: () => {},
  });
  const rtcOf = (localId, peerId, role) => ({
    localId,
    peerId,
    role,
    signaling: signaling(localId),
    configuration: { iceServers: [] },
  });
  const served = [];
  const peer = new MetacomPeer({
    rtc: rtcOf(host, guest, 'answerer'),
    protection: { session: 'required', ...policies.host },
  });
  const deliver = async (message) => served.push(message);
  peer.register('pairing', { deliver }, { protect: true });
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
  return { peer, client, seen, served, ids: [host, guest] };
};

const sourcesOf = async (lib) => {
  const hub = hubOf(lib);
  const { user, one, two } = await ownPair(lib, hub);
  const scope = `account:${user.userId}`;
  return { scope, one: one.app.identity, two: two.app.identity };
};

test('only a strict true from verify accepts a peer', async (t) => {
  const lib = await load();
  const { scope, one, two } = await sourcesOf(lib);
  const { handshakeIdentity } = lib.credential;
  const answers = [1, {}, 'true', null];
  for (const answer of answers) {
    const pair = await rawPairOf(lib, t, {
      host: {
        identity: handshakeIdentity(one, scope),
        verify: () => answer,
        requireKey: true,
      },
      guest: { identity: handshakeIdentity(two, scope), verify: () => true },
    });
    assert.equal(pair.seen.open, 0);
    assert.equal(
      pair.peer.protection(pair.ids[1])?.endpoint?.state === 'established',
      false,
    );
  }
  const thrown = await rawPairOf(lib, t, {
    host: { identity: handshakeIdentity(one, scope), verify: () => true },
    guest: {
      identity: handshakeIdentity(two, scope),
      verify: () => {
        throw new Error('no');
      },
    },
  });
  assert.equal(thrown.seen.open, 0);
});

test('a signature replayed from another session is refused', async (t) => {
  const lib = await load();
  const { scope, one, two } = await sourcesOf(lib);
  const { handshakeIdentity } = lib.credential;
  const recorded = [];
  const recording = {
    ...two,
    sign: async (args) => {
      const given = await two.sign(args);
      recorded.push(given);
      return given;
    },
  };
  const policies = (source) => ({
    host: {
      identity: handshakeIdentity(one, scope),
      verify: () => true,
      requireKey: true,
    },
    guest: { identity: handshakeIdentity(source, scope), verify: () => true },
  });
  const first = await rawPairOf(lib, t, policies(recording));
  assert.equal(first.seen.open, 1);
  first.client.close();
  first.peer.close();
  const replaying = { ...two, sign: async () => recorded[0] };
  const second = await rawPairOf(lib, t, policies(replaying));
  assert.equal(second.seen.open, 0);
});

const boardOf = async () => {
  const { createProtectionBoard } = await import(
    `${STATIC}protection-board.js`
  );
  return createProtectionBoard();
};

test('a link is on the board while it lasts, with its owner', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const board = await boardOf();
  const { user, one, two } = await ownPair(lib, hub, { ...RETRY, board });
  t.after(() => stop(one, two));
  const remote = two.app.deviceId;
  online(hub, one, two);
  start(one, two);
  await until(() => linked(one, two) && linked(two, one));
  const label = 'Direct, end-to-end encrypted';
  assert.equal(board.state(`mesh:${remote}`).description.label, label);
  assert.equal(board.describeOwner(user.userId).label, label);
  assert.equal(board.summary.notice, '');
  assert.equal(board.summary.descriptions.length, 0);
  one.mesh.stop();
  assert.equal(board.state(`mesh:${remote}`), null);
  assert.equal(board.describeOwner(user.userId), null);
});

test('a link that failed shows its code and when it retries', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const timing = { retry: 60_000, retryMax: 60_000 };
  const pair = await pairOfLimited(lib, hub, timing, 'offerer');
  const { failing, other } = pair;
  const board = await boardOf();
  failing.mesh.board = board;
  t.after(() => stop(failing, other));
  online(hub, failing, other);
  start(failing, other);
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

const heldOf = (side) => {
  const held = gate();
  const { sign } = side.app.identity;
  side.app.identity.sign = async (args) => {
    await held.promise;
    return sign(args);
  };
  return held;
};

test('a retry builds a fresh link and keeps the backoff', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const timing = { retry: 60_000, retryMax: 240_000 };
  const pair = await pairOfLimited(lib, hub, timing, 'offerer');
  const { failing, other, state } = pair;
  const board = await boardOf();
  failing.mesh.board = board;
  t.after(() => stop(failing, other));
  online(hub, failing, other);
  const built = new Set();
  const remote = other.app.deviceId;
  failing.mesh.on('links', () => {
    const link = failing.mesh.links.get(remote);
    if (link) built.add(link);
  });
  start(failing, other);
  await until(() => failing.mesh.cooldowns.has(remote), cycleOf(lib, 0));
  assert.equal(built.size, 1);
  const refused = state.refused;
  const first = failing.mesh.cooldowns.get(remote);
  assert.equal(first.delay, 60_000);
  const held = heldOf(failing);
  assert.equal(board.retry(`failed:${remote}`), true);
  await until(() => failing.mesh.links.has(remote));
  assert.deepEqual(failing.mesh.cooldowns.get(remote), first);
  assert.equal(board.state(`failed:${remote}`), null);
  const connecting = board.state(`connecting:${remote}`).description;
  assert.equal(connecting.label, 'Connecting…');
  held.release();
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
  t.after(() => stop(failing, other));
  online(hub, failing, other);
  const remote = other.app.deviceId;
  start(failing, other);
  await until(() => failing.mesh.cooldowns.has(remote), cycleOf(lib, 0));
  const held = heldOf(failing);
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
  t.after(() => stop(failing, other));
  online(hub, failing, other);
  start(failing, other);
  const remote = other.app.deviceId;
  await until(() => failing.mesh.failures.has(remote), cycleOf(lib, 0));
  const { until: due } = failing.mesh.failures.get(remote);
  const name = `failed:${remote}`;
  assert.equal(board.state(name).until, due);
  other.entry.status = 'offline';
  hub.changed();
  await until(() => board.state(name).until === 0);
  assert.equal(board.state(name).canRetry, true);
  other.entry.status = 'online';
  hub.changed();
  await until(() => board.state(name).until === due);
});

test('a device shows that it connects until it links or fails', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const timing = { retry: 60_000, retryMax: 60_000 };
  const pair = await pairOfLimited(lib, hub, timing, 'answerer');
  const { failing, other, state } = pair;
  const board = await boardOf();
  failing.mesh.board = board;
  t.after(() => stop(failing, other));
  online(hub, failing, other);
  start(failing, other);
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

test('the notes of a mesh say linked, without any secret', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const board = await boardOf();
  const { user, one, two } = await ownPair(lib, hub, { ...RETRY, board });
  t.after(() => stop(one, two));
  assert.deepEqual(one.mesh.notes(), []);
  online(hub, one, two);
  start(one, two);
  await until(() => linked(one, two) && linked(two, one));
  const found = one.mesh.notes();
  assert.equal(found.length, 1);
  const [note] = found;
  assert.equal(note.device, two.app.deviceId);
  assert.equal(note.state, 'linked');
  assert.equal(note.owner, user.userId);
  const text = JSON.stringify(found);
  assert.equal(text.includes('exporter'), false);
  assert.equal(text.includes('credential'), false);
  const { describeTransport } = await import(
    `${STATIC}transport-protection.js`
  );
  const label = describeTransport(note.protection, { kind: 'mesh' }).label;
  assert.equal(label, board.state(`mesh:${note.device}`).description.label);
  one.mesh.stop();
  assert.deepEqual(one.mesh.notes(), []);
});

test('the notes of a mesh follow a failure and its retry', async (t) => {
  const lib = await load();
  const hub = hubOf(lib);
  const timing = { retry: 60_000, retryMax: 60_000 };
  const pair = await pairOfLimited(lib, hub, timing, 'answerer');
  const { failing, other } = pair;
  const board = await boardOf();
  failing.mesh.board = board;
  t.after(() => stop(failing, other));
  online(hub, failing, other);
  start(failing, other);
  const remote = other.app.deviceId;
  await until(() => failing.mesh.failures.has(remote), cycleOf(lib, 0));
  const [failed] = failing.mesh.notes();
  assert.equal(failed.state, 'failed');
  assert.equal(failed.device, remote);
  assert.equal(failed.protection.endpoint.state, 'failed');
  assert.match(failed.protection.endpoint.code, /^E[A-Z]+$/);
  assert.equal(failed.until, failing.mesh.failures.get(remote).until);
  other.entry.status = 'offline';
  hub.changed();
  await until(() => failing.mesh.notes()[0].until === 0);
  const held = heldOf(failing);
  other.entry.status = 'online';
  hub.changed();
  await until(() => failing.mesh.notes()[0].until > 0);
  assert.equal(await failing.mesh.retry(remote), true);
  const [connecting] = failing.mesh.notes();
  assert.equal(connecting.state, 'connecting');
  assert.equal(connecting.protection, null);
  held.release();
});
