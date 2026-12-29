({
  name: 'Account lists test',
  options: {},

  async run(t) {
    const open = node.module.createRequire(`${process.cwd()}/`);
    const { createKit } = open('./test/fixtures/multi-device/chats-kit.js');
    const { patch } = open('./test/fixtures/multi-device/session-client.js');
    const isRefused = (value) => value instanceof DomainError;
    const kit = await createKit({ domain, network: '10.0.30', isRefused });
    const { ok, isCode } = kit;
    const { list } = kit.lib;
    const service = domain.accounts;

    let count = 0;
    const fresh = () => kit.user(`account-${++count}`);
    const append = (client, user, events) =>
      service.append(client, { userId: user.userId, events });
    const stranger = { source: '10.0.30.250' };

    await t.test('Accept founds the list from the waiting events', async () => {
      const user = await fresh();
      await user.add('b');
      const client = await kit.login(user, 'a', { accept: false });
      const events = user.texts();
      domain.auth.states.get(client).founding = null;
      isCode(await domain.admission.request(client, {}), 'admission/events');
      const again = await kit.login(user, 'a', { accept: false });
      ok(await domain.admission.request(again, {}));
      node.assert.strictEqual(await service.recordOf(user.userId), null);
      await kit.decide(user, 'accept');
      const record = await service.recordOf(user.userId);
      node.assert.strictEqual(record.head, user.state().head);
      node.assert.strictEqual(record.seq, 2);
      const own = await kit.login(user, 'b');
      const view = ok(await domain.admission.request(own, {}));
      node.assert.strictEqual(view.state, 'accepted');
      const read = ok(await service.read(own, { userId: user.userId }));
      node.assert.deepStrictEqual(
        read.events.map((item) => item.text),
        events,
      );
      node.assert.strictEqual(read.record.head, user.state().head);
      node.assert.strictEqual(read.record.pace, undefined);
    });

    await t.test('A refused account loses its waiting events', async () => {
      const user = await fresh();
      const client = await kit.login(user, 'a', { accept: false });
      ok(await domain.admission.request(client, {}));
      await kit.decide(user, 'refuse');
      const { products } = db.globalstorage;
      const options = { entity: 'account-founding', scope: 'local:admission' };
      node.assert.strictEqual(await products.read(user.userId, options), null);
      await kit.decide(user, 'accept');
      node.assert.strictEqual(await service.recordOf(user.userId), null);
      await kit.login(user, 'a', { accept: false });
      const record = await service.recordOf(user.userId);
      node.assert.strictEqual(record.head, user.state().head);
    });

    await t.test('A removed device loses its session', async () => {
      const user = await fresh();
      await user.add('b');
      const first = await kit.login(user, 'a');
      const second = await kit.login(user, 'b');
      ok(await append(first, user, [await user.remove('b')]));
      node.assert.strictEqual(domain.auth.principal(second), null);
      const closed = second.events.find((item) => item.name === 'auth/closed');
      node.assert.strictEqual(closed?.data.reason, 'revoked');
      await node.assert.rejects(kit.login(user, 'b'));
    });

    await t.test('An event that lost to another is refused', async () => {
      const user = await fresh();
      const client = await kit.login(user, 'a');
      const before = user.state();
      ok(await append(client, user, [await user.rotate()]));
      const admin = user.devices.a;
      const late = await list.createRecovery({
        state: before,
        issuer: admin.deviceId,
        signPrivate: admin.keys.signPrivate,
        recovery: user.recovery().payload,
        seed: user.seedOf(before.number),
      });
      isCode(await append(client, user, [late.text]), 'entry/prior');
    });

    await t.test('Only the administrator device issues events', async () => {
      const user = await fresh();
      const helper = await user.add('b');
      const client = await kit.login(user, 'a');
      const pop = await list.signPop({
        userId: user.userId,
        deviceId: helper.deviceId,
        action: 'admin',
        signPrivate: helper.keys.signPrivate,
      });
      const made = {
        text: await kit.signEvent(helper, {
          v: list.VERSION,
          userId: user.userId,
          prev: user.state().head,
          action: 'admin',
          issuer: helper.deviceId,
          to: helper.deviceId,
          pop,
        }),
      };
      isCode(await append(client, user, [made.text]), 'account/issuer');
    });

    await t.test('A key must be sealed to the full devices', async () => {
      const user = await fresh();
      const client = await kit.login(user, 'a');
      const other = await fresh();
      const ghost = other.state().devices[0];
      const state = user.state();
      const devices = [...state.devices, ghost].toSorted((a, b) =>
        a.deviceId < b.deviceId ? -1 : 1,
      );
      const admin = user.devices.a;
      const made = await list.createRecovery({
        state: { ...state, devices },
        issuer: admin.deviceId,
        signPrivate: admin.keys.signPrivate,
        recovery: user.recovery().payload,
        seed: user.seed(),
      });
      isCode(await append(client, user, [made.text]), 'account/key');
    });

    await t.test('A removed device never comes back', async () => {
      const user = await fresh();
      const client = await kit.login(user, 'a');
      const added = await user.add('b');
      ok(await append(client, user, [user.texts().at(-1)]));
      const pop = await list.signPop({
        userId: user.userId,
        device: added.descriptor,
        action: 'add',
        signPrivate: added.keys.signPrivate,
      });
      ok(await append(client, user, [await user.remove('b')]));
      const admin = user.devices.a;
      const state = user.state();
      const isOther = (item) => item.deviceId !== added.deviceId;
      const again = await list.createAdd({
        state: { ...state, devices: state.devices.filter(isOther) },
        issuer: admin.deviceId,
        signPrivate: admin.keys.signPrivate,
        device: added.descriptor,
        pop,
        seed: user.seed(),
      });
      isCode(await append(client, user, [again.text]), 'account/known-device');
    });

    await t.test('The administrator device is not removed', async () => {
      const user = await fresh();
      const client = await kit.login(user, 'a');
      const admin = user.devices.a;
      const text = await kit.signEvent(admin, {
        v: list.VERSION,
        userId: user.userId,
        prev: user.state().head,
        action: 'remove',
        issuer: admin.deviceId,
        deviceId: admin.deviceId,
      });
      isCode(await append(client, user, [text]), 'account/admin');
    });

    await t.test(
      'A recovery needs no session and names the admin',
      async () => {
        const user = await fresh();
        await kit.login(user, 'a');
        const lost = user.devices.a.deviceId;
        const found = await user.recover('c');
        ok(await append(stranger, user, [user.texts().at(-1)]));
        const record = await service.recordOf(user.userId);
        node.assert.strictEqual(record.admin, found.deviceId);
        const old = record.devices.find((item) => item.deviceId === lost);
        node.assert.notStrictEqual(old.removed, 0);
        isCode(
          await append(stranger, user, [await user.rotate()]),
          'auth/required',
        );
      },
    );

    await t.test('Events take from a stock that grows daily', async () => {
      const user = await fresh();
      const client = await kit.login(user, 'a');
      const stock = config.accounts.stock;
      for (let i = 0; i < stock; i++) {
        ok(await append(client, user, [await user.rotate()]));
      }
      const before = Date.now();
      const refused = await append(client, user, [await user.rotate()]);
      isCode(refused, 'account/rate');
      node.assert.ok(Date.parse(refused.cause) > before);
      const record = await service.recordOf(user.userId);
      node.assert.strictEqual(record.pace.stock, 0);
    });

    await t.test('An address asks up to its rate', async () => {
      const { userId } = await fresh();
      const origin = 'https://chat.example';
      const ask = (source) => service.challenge({ source }, { userId, origin });
      const restore = patch(config.accounts, { rate: 2 });
      const [first, second] = ['10.0.29.1', '10.0.29.2'];
      const network = [1, 2, 3].map((n) => `2001:db8:29:1::${n}`);
      try {
        ok(await ask(first));
        ok(await ask(first));
        isCode(await ask(first), 'account/rate');
        ok(await ask(second));
        ok(await ask(network[0]));
        ok(await ask(network[1]));
        isCode(await ask(network[2]), 'account/rate');
        ok(await ask('2001:db8:29:2::1'));
      } finally {
        restore();
      }
    });

    await t.test('A recovery passes eight times a day', async () => {
      const user = await fresh();
      await kit.login(user, 'a');
      for (let i = 0; i < 8; i++) {
        await user.recover(`r${i}`);
        ok(await append(stranger, user, [user.texts().at(-1)]));
      }
      await user.recover('r8');
      isCode(
        await append(stranger, user, [user.texts().at(-1)]),
        'account/rate',
      );
    });

    await t.test('An account list is read by those who share it', async () => {
      const user = await fresh();
      const client = await kit.login(user, 'a');
      for (let i = 0; i < 3; i++) {
        ok(await append(client, user, [await user.rotate()]));
      }
      const page = ok(
        await service.read(client, { userId: user.userId, after: 1, limit: 2 }),
      );
      node.assert.strictEqual(
        page.events.map((item) => item.seq).join(),
        '2,3',
      );
      node.assert.strictEqual(page.record.seq, 4);
      const other = await fresh();
      const outside = await kit.login(other, 'a');
      isCode(
        await service.read(outside, { userId: user.userId }),
        'account/missing',
      );
      isCode(
        await service.read(client, { userId: user.userId, limit: 257 }),
        'account/invalid',
      );
    });

    await t.test(
      'A device of the list reads it from another account',
      async () => {
        const user = await fresh();
        await user.add('b');
        await user.add('c');
        const owner = await kit.login(user, 'a');
        ok(await append(owner, user, [await user.remove('c')]));
        const other = await fresh();
        const signedAs = async (deviceId) => {
          const client = await kit.login(other, 'a');
          const state = domain.auth.states.get(client);
          state.principal = { ...state.principal, deviceId };
          return client;
        };
        const args = { userId: user.userId };
        const listed = await signedAs(user.devices.b.deviceId);
        const page = ok(await service.read(listed, args));
        node.assert.strictEqual(page.record.head, user.state().head);
        isCode(await service.subscribe(listed, args), 'account/missing');
        const removed = await signedAs(user.devices.c.deviceId);
        isCode(await service.read(removed, args), 'account/missing');
        const foreign = await signedAs(other.devices.a.deviceId);
        isCode(await service.read(foreign, args), 'account/missing');
        const unknown = { userId: 'f'.repeat(64) };
        isCode(await service.read(listed, unknown), 'account/missing');
      },
    );

    await t.test('A watcher hears the new head', async () => {
      const user = await fresh();
      const client = await kit.login(user, 'a');
      const head = ok(await service.subscribe(client, { userId: user.userId }));
      node.assert.strictEqual(head.seq, 1);
      ok(await append(client, user, [await user.rotate()]));
      const heard = client.events.filter(
        (item) => item.name === 'account/head',
      );
      node.assert.strictEqual(heard.at(-1)?.data.head, user.state().head);
    });

    await t.test('The record follows the list after a crash', async () => {
      const user = await fresh();
      const client = await kit.login(user, 'a');
      const before = await service.recordOf(user.userId);
      ok(await append(client, user, [await user.rotate()]));
      const { products } = db.globalstorage;
      const options = { sync: 'local' };
      await products.set(
        'account-record',
        'local:accounts',
        user.userId,
        before,
        options,
      );
      service.records.delete(user.userId);
      const record = await service.recordOf(user.userId);
      node.assert.strictEqual(record.seq, 2);
      node.assert.strictEqual(record.head, user.state().head);
    });

    await t.test('An account list is a ledger', async () => {
      const user = await fresh();
      const client = await kit.login(user, 'a');
      await user.add('b');
      await user.add('c');
      const events = user.texts().slice(-2);
      ok(await append(client, user, events));
      const log = service.logOf(user.userId);
      const head = await log.head();
      node.assert.strictEqual(head.seq, 3);
      await node.assert.rejects(log.erase(2, { mark: 3 }), {
        code: 'EINVALID',
      });
      const items = [{ operation: 'x', content: {} }];
      await node.assert.rejects(log.append(items), { name: 'TypeError' });
      node.assert.strictEqual((await log.head()).seq, 3);
    });

    await t.test('A recovery code reads the newest list', async () => {
      const user = await fresh();
      const client = await kit.login(user, 'a');
      await user.add('b');
      ok(await append(client, user, [user.texts().at(-1)]));
      ok(await append(client, user, [await user.remove('b')]));
      const { userId } = user;
      const origin = 'https://chat.example';
      const reader = { source: '10.0.30.251' };
      const asked = ok(await service.challenge(reader, { userId, origin }));
      const { auth } = domain.auth.library();
      node.assert.strictEqual(
        asked.audience,
        await auth.originAudience(origin),
      );
      const signOf = (rescue, held) => {
        const { challenge, audience } = held;
        const body = { userId, challenge, audience };
        return kit.signWith(rescue.keys.sign.privateKey, 'account-read', body);
      };
      const code = user.recovery();
      const sig = await signOf(code, asked);
      const { challenge } = asked;
      const args = { userId, challenge, sig, limit: 2 };
      const first = ok(await service.recoverRead(reader, args));
      node.assert.strictEqual(first.events.length, 2);
      const rest = ok(await service.recoverRead(reader, { ...args, after: 2 }));
      node.assert.strictEqual(rest.events.at(-1).text, user.texts().at(-1));
      node.assert.strictEqual(rest.record.head, user.state().head);
      isCode(await service.recoverRead(stranger, args), 'account/denied');
      const other = await fresh();
      const foreign = await signOf(other.recovery(), asked);
      const wrong = { ...args, sig: foreign };
      isCode(await service.recoverRead(reader, wrong), 'account/denied');
      ok(await append(client, user, [await user.rotate()]));
      isCode(await service.recoverRead(reader, args), 'account/denied');
      const renewed = { ...args, sig: await signOf(user.recovery(), asked) };
      ok(await service.recoverRead(reader, renewed));
      service.challenges.get(reader).expires = 0;
      isCode(await service.recoverRead(reader, renewed), 'account/denied');
      const unknown = '0'.repeat(64);
      const none = ok(
        await service.challenge(reader, { userId: unknown, origin }),
      );
      const blind = await signOf(user.recovery(), none);
      const nobody = { userId: unknown, challenge: none.challenge, sig: blind };
      isCode(await service.recoverRead(reader, nobody), 'account/denied');
      const bad = { ...args, sig: 'x' };
      isCode(await service.recoverRead(reader, bad), 'account/invalid');
    });
  },
});
