({
  name: 'Sign-in binding test',
  options: {},

  async run(t) {
    const ORIGIN = 'https://chat.example';
    const root = process.cwd();
    const open = (file) => {
      const path = node.path.join(root, file);
      return node.module.createRequire(path)(path);
    };
    const build = open('test/fixtures/multi-device/membership-build.js');
    const lib = await build.addStore(await build.load());
    const protocol = open('application/static/auth.js');
    const upstream = open('application/static/upstream-auth.js');
    const scopes = open('application/static/scopes.js');
    const { w, events } = await build.chain(lib);
    const { b } = w.devices;
    const backend = lib.store.createMemoryBackend();
    await lib.store.initStore({ backend, genesis: w.genesis.text });
    const store = await lib.store.openStore({ backend });
    for (const text of events) await store.submit(text);

    const { Metacom, Server } = metarhia.metacom;
    const { host, port } = application.server;
    const target = `ws://${host || '127.0.0.1'}:${port}/`;
    const trusting = { session: 'required', verify: async () => true };
    const quiet = () => {};
    const silent = { log: quiet, info: quiet, warn: quiet, error: quiet };
    const opened = [];

    const connect = async (url, protection) => {
      const options = protection ? { protection } : {};
      const client = Metacom.create(url, options);
      opened.push(client);
      await client.open();
      return client;
    };

    const signed = [];
    const identity = {
      respond: (request) => {
        signed.push(request.channel);
        return protocol.answerChallenge({
          ...request,
          keys: { deviceId: b.deviceId, ...b.keys },
          descriptor: b.record,
          genesis: w.genesis.text,
          store,
        });
      },
    };

    const signIn = (client, who = identity, origin = ORIGIN) => {
      const auth = upstream.createUpstreamAuth({ identity: who, origin });
      return auth.restore(client);
    };

    const observe = (unit, name) => {
      const original = unit[name];
      const results = new WeakMap();
      unit[name] = (client, args) => {
        const result = original(client, args);
        results.set(client, result);
        return result;
      };
      const restore = () => {
        unit[name] = original;
      };
      return { results, restore };
    };

    const serverOf = (state) => {
      const { sessions, states } = domain.auth;
      const members = sessions.get(w.genesis.userId) ?? [];
      return [...members].find(
        (one) => states.get(one)?.principal?.sessionId === state.sessionId,
      );
    };

    const signedIn = async () => {
      const client = await connect(target, trusting);
      const state = await signIn(client);
      node.assert.strictEqual(state.state, 'authenticated', state.code);
      await client.load('protected');
      return { client, server: serverOf(state) };
    };

    const closeBoth = async ({ client, server }) => {
      const closed = server.toPromise('close');
      client.close();
      await closed;
    };

    const isCounted = () => {
      const { sessions, total } = domain.auth;
      let members = 0;
      for (const set of sessions.values()) members += set.size;
      return members === total;
    };

    const isReleased = (client) => {
      const { sessions, states } = domain.auth;
      const members = sessions.get(w.genesis.userId);
      return !members?.has(client) && states.get(client) === undefined;
    };

    const startRelay = async (toward) => {
      const algorithm = { name: 'Ed25519' };
      const usages = ['sign', 'verify'];
      const { subtle } = node.crypto.webcrypto;
      const keys = await subtle.generateKey(algorithm, true, usages);
      const { publicKey, privateKey } = keys;
      const relay = new Server(
        { console: silent },
        {
          host: '127.0.0.1',
          port: 0,
          protocol: 'http',
          timeouts: { bind: 100 },
          generateId: () => node.crypto.randomUUID(),
          protection: { session: 'auto', identity: { publicKey, privateKey } },
        },
      );
      const forward = (method) => async (args) => {
        try {
          return await toward.api.auth[method](args);
        } catch (error) {
          return error;
        }
      };
      relay.register('auth', {
        challenge: forward('challenge'),
        authenticate: forward('authenticate'),
      });
      await relay.listen();
      const address = relay.httpServer.address();
      return { relay, url: `ws://127.0.0.1:${address.port}/` };
    };

    const finish = async (relay) => {
      for (const client of opened.splice(0)) client.close();
      if (relay) await relay.close();
      await metarhia.metautil.delay(50);
      domain.auth.shared().cache.forget(w.genesis.userId);
    };

    await t.test('The direct path signs in over its own session', async () => {
      signed.length = 0;
      const client = await connect(target, trusting);
      node.assert.strictEqual(client.protection.endpoint.state, 'established');
      const state = await signIn(client);
      node.assert.strictEqual(state.state, 'authenticated', state.code);
      node.assert.strictEqual(state.deviceId, b.deviceId);
      node.assert.strictEqual(state.userId, w.genesis.userId);
      node.assert.strictEqual(signed.length, 1);
      await finish();
    });

    await t.test('A relay with its own key cannot pass a sign-in', async () => {
      signed.length = 0;
      const toward = await connect(target, trusting);
      await toward.load('auth');
      const established = toward.protection.endpoint.state;
      node.assert.strictEqual(established, 'established');
      const { relay, url } = await startRelay(toward);
      const client = await connect(url, trusting);
      node.assert.strictEqual(client.protection.endpoint.state, 'established');
      const relayPrint = client.protection.endpoint.peer.fingerprint;
      const nodePrint = toward.protection.endpoint.peer.fingerprint;
      node.assert.notStrictEqual(relayPrint, nodePrint);
      const state = await signIn(client);
      node.assert.strictEqual(state.state, 'failed');
      node.assert.strictEqual(state.code, 'auth/binding');
      node.assert.strictEqual(signed.length, 1);
      await finish(relay);
    });

    await t.test('A relay without a session toward the node', async () => {
      signed.length = 0;
      const toward = await connect(target);
      await toward.load('auth');
      const state = toward.protection.endpoint.state;
      node.assert.notStrictEqual(state, 'established');
      const { relay, url } = await startRelay(toward);
      const client = await connect(url, trusting);
      const result = await signIn(client);
      node.assert.strictEqual(result.state, 'failed');
      node.assert.strictEqual(result.code, 'auth/session');
      node.assert.strictEqual(signed.length, 0);
      const plain = await signIn(toward);
      node.assert.strictEqual(plain.state, 'failed');
      node.assert.strictEqual(plain.code, 'auth/session');
      node.assert.strictEqual(signed.length, 0);
      await finish(relay);
    });

    await t.test('A sign-in closed while verifying keeps nothing', async () => {
      const { auth } = domain;
      const { channel } = auth;
      const held = new Map();
      auth.channel = async (client, challengeId) => {
        const bytes = await channel(client, challengeId);
        const reached = held.get(challengeId);
        if (reached === undefined) return bytes;
        held.delete(challengeId);
        const closed = client.toPromise('close');
        reached(client);
        await closed;
        return bytes;
      };
      const authenticating = observe(domain.auth, 'authenticate');
      try {
        for (let i = 0; i < 4; i++) {
          const client = await connect(target, trusting);
          const { promise, resolve } = Promise.withResolvers();
          const holding = {
            respond: async (request) => {
              const read = await protocol.readChallenge(request.challenge);
              held.set(read.challengeId, resolve);
              return identity.respond(request);
            },
          };
          const pending = signIn(client, holding);
          const server = await promise;
          client.close();
          const result = await pending;
          node.assert.notStrictEqual(result.state, 'authenticated');
          const refused = await authenticating.results.get(server);
          node.assert.ok(isReleased(server));
          node.assert.ok(isCounted());
          node.assert.strictEqual(refused.code, 'auth/session');
        }
      } finally {
        auth.channel = channel;
        authenticating.restore();
      }
      const later = await signedIn();
      const { server } = later;
      node.assert.ok(server);
      node.assert.ok(isCounted());
      await closeBoth(later);
      node.assert.ok(isReleased(server));
      node.assert.ok(isCounted());
      await finish();
    });

    await t.test('A challenge for a closed link is not kept', async () => {
      const { auth } = domain;
      const { library, stateOf } = auth;
      const real = library();
      const closing = 'https://closing.example';
      let last = null;
      let reached = null;
      const originAudience = async (origin) => {
        if (origin === closing) {
          const client = last;
          const closed = client.toPromise('close');
          reached(client);
          await closed;
        }
        return real.auth.originAudience(origin);
      };
      auth.stateOf = (client) => {
        last = client;
        return stateOf(client);
      };
      auth.library = () => ({
        ...real,
        auth: { ...real.auth, originAudience },
      });
      const challenging = observe(domain.auth, 'challenge');
      try {
        const client = await connect(target, trusting);
        const { promise, resolve } = Promise.withResolvers();
        reached = resolve;
        const pending = signIn(client, identity, closing);
        const server = await promise;
        client.close();
        const result = await pending;
        node.assert.notStrictEqual(result.state, 'authenticated');
        const refused = await challenging.results.get(server);
        node.assert.strictEqual(auth.table.count(server), 0);
        node.assert.ok(isReleased(server));
        node.assert.strictEqual(refused.code, 'auth/session');
      } finally {
        auth.stateOf = stateOf;
        auth.library = library;
        challenging.restore();
      }
      await finish();
    });

    await t.test(
      'A members watch closed while opening is not kept',
      async () => {
        const { chain } = domain;
        const { open } = chain;
        const isWatching = (server) => {
          const set = chain.subscribers.get(w.genesis.userId);
          return set?.has(server) ?? false;
        };
        const { client, server } = await signedIn();
        const { promise, resolve } = Promise.withResolvers();
        chain.open = async (one) => {
          const found = await open(one);
          if (one !== server) return found;
          const closed = one.toPromise('close');
          resolve();
          await closed;
          return found;
        };
        const subscribing = observe(chain, 'subscribe');
        try {
          const pending = client.api.protected.members().catch(() => null);
          await promise;
          client.close();
          await pending;
          const refused = await subscribing.results.get(server);
          node.assert.strictEqual(isWatching(server), false);
          node.assert.strictEqual(refused.code, 'auth/required');
        } finally {
          chain.open = open;
          subscribing.restore();
        }
        const later = await signedIn();
        await later.client.api.protected.members();
        node.assert.strictEqual(isWatching(later.server), true);
        await closeBoth(later);
        node.assert.strictEqual(isWatching(later.server), false);
        await finish();
      },
    );

    await t.test('A scope watch closed while checked is not kept', async () => {
      const service = domain.protected;
      const { open, confirm } = service;
      const scope = scopes.personalScope(w.genesis.userId);
      const entry = {
        id: `closing-${scope}`,
        text: scope,
        lengths: [],
        envelopes: [],
        subscribers: new Set(),
      };
      service.open = (found) => (found.text === scope ? entry : open(found));
      const { client, server } = await signedIn();
      const { promise, resolve } = Promise.withResolvers();
      service.confirm = (one, principal, found, kind) => {
        const check = confirm(one, principal, found, kind);
        if (one !== server) return check;
        return async () => {
          const result = await check();
          const closed = one.toPromise('close');
          resolve();
          await closed;
          return result;
        };
      };
      const subscribing = observe(service, 'subscribe');
      try {
        const subscribe = client.api.protected.subscribe({ scope });
        const pending = subscribe.catch(() => null);
        await promise;
        client.close();
        await pending;
        const refused = await subscribing.results.get(server);
        node.assert.strictEqual(entry.subscribers.has(server), false);
        node.assert.strictEqual(refused.code, 'auth/required');
        service.confirm = confirm;
        const later = await signedIn();
        const head = await later.client.api.protected.subscribe({ scope });
        node.assert.strictEqual(head.head, 0);
        node.assert.strictEqual(entry.subscribers.has(later.server), true);
        await closeBoth(later);
        node.assert.strictEqual(entry.subscribers.has(later.server), false);
      } finally {
        service.open = open;
        service.confirm = confirm;
        subscribing.restore();
      }
      await finish();
    });
  },
});
