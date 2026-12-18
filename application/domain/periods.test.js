({
  name: 'Periods test',
  options: {},

  async run(t) {
    const root = process.cwd();
    const open = (file) => {
      const path = node.path.join(root, file);
      return node.module.createRequire(path)(path);
    };
    const { createKit } = open('test/fixtures/multi-device/chats-kit.js');
    const { patch } = open('test/fixtures/multi-device/session-client.js');
    const isRefused = (value) => value instanceof DomainError;
    const kit = await createKit({ domain, network: '10.0.9', isRefused });
    const self = domain.periods;
    const chain = self.chain();

    const ok = (value) => {
      node.assert.ok(!isRefused(value), `${value?.code}`);
      return value;
    };
    const isCode = (value, code) => {
      node.assert.ok(isRefused(value), `${code} expected`);
      node.assert.strictEqual(value.code, code);
    };

    const reader = await kit.user('periods-reader');
    const client = await kit.login(reader, 'a');
    const admin = await kit.nodeAdmin();
    const chief = await kit.login(admin, 'a');

    // The timer of the node stays off while a test drives the check
    self.end();
    self.stopped = false;
    self.aborter = new AbortController();
    const blank = { cursor: null, current: null, last: null };
    const lists = config.periods.lists;
    const finish = async () => {
      for (let i = 0; i < 64; i++) {
        await self.advance();
        const record = await self.checkOf();
        if (record.current === null) return record;
        node.assert.strictEqual(record.current.error, '');
      }
      throw new Error('The check did not end');
    };

    try {
      await t.test(
        'A check runs to its end and keeps its last run',
        async () => {
          const { scope: chat, text } = await kit.found(reader, 'a', {
            mode: 'open',
          });
          ok(await domain.chats.append(client, { chat, ops: [text] }));
          ok(await self.confirm(chief, { time: Date.now() }));
          await self.save(blank);
          config.periods.lists = 1;
          const before = Date.now();
          const { last } = await finish();
          node.assert.strictEqual(last.valid, true);
          node.assert.strictEqual(last.count, 0);
          node.assert.strictEqual(last.problems.length, 0);
          node.assert.ok(last.steps >= 1);
          node.assert.ok(last.started >= before);
          node.assert.ok(last.finished >= last.started);
          const delay = await self.advance();
          node.assert.ok(delay > 0 && delay <= config.periods.every);
          node.assert.strictEqual((await self.checkOf()).current, null);
          const shown = ok(await self.check(chief));
          node.assert.strictEqual(
            JSON.stringify(shown.last),
            JSON.stringify(last),
          );
          node.assert.strictEqual(shown.current, null);
          isCode(await self.check(client), 'periods/forbidden');
        },
      );

      await t.test(
        'Steps pass the cursor; totals are of the check',
        async () => {
          await self.save(blank);
          const problem = (seq) => ({
            period: 0,
            entity: 'chat-entry',
            scope: 'chat:open:AAAAAAAAAAAAAAAAAAAAAA',
            seq,
            id: '',
            reason: 'Entry is not linked',
          });
          const steps = [
            { valid: false, count: 1, problems: [problem(1)], cursor: 'c1' },
            {
              valid: false,
              count: 2,
              problems: [problem(1), problem(2)],
              cursor: null,
            },
          ];
          const calls = [];
          const stepped = async (options) => {
            calls.push({ limit: options.limit, cursor: options.cursor });
            return steps[calls.length - 1];
          };
          const restore = patch(chain, { verify: stepped });
          try {
            await self.advance();
            const running = await self.checkOf();
            node.assert.strictEqual(running.cursor, 'c1');
            node.assert.strictEqual(running.current.count, 1);
            await self.advance();
          } finally {
            restore();
          }
          const expected = [
            { limit: config.periods.lists, cursor: null },
            { limit: config.periods.lists, cursor: 'c1' },
          ];
          node.assert.strictEqual(
            JSON.stringify(calls),
            JSON.stringify(expected),
          );
          const { last, current } = await self.checkOf();
          node.assert.strictEqual(current, null);
          node.assert.strictEqual(last.valid, false);
          node.assert.strictEqual(last.steps, 2);
          node.assert.strictEqual(last.count, 2);
          node.assert.strictEqual(last.problems.length, 2);
        },
      );

      await t.test(
        'A check the storage no longer knows starts again',
        async () => {
          const current = {
            started: 1,
            finished: 0,
            steps: 5,
            valid: false,
            count: 3,
            problems: [],
            error: '',
          };
          await self.save({ cursor: 'gone', current, last: null });
          const { last } = await finish();
          node.assert.strictEqual(last.valid, true);
          node.assert.strictEqual(last.count, 0);
          node.assert.ok(last.started > 1);
        },
      );

      await t.test(
        'A failed step keeps its error and is tried again',
        async () => {
          await self.save(blank);
          const failing = async () => {
            throw new Error('Disk is gone');
          };
          const restore = patch(chain, { verify: failing });
          try {
            const delay = await self.advance();
            node.assert.strictEqual(delay, config.periods.retry);
          } finally {
            restore();
          }
          const record = await self.checkOf();
          node.assert.strictEqual(record.current.error, 'Disk is gone');
          const { last } = await finish();
          node.assert.strictEqual(last.valid, true);
          node.assert.strictEqual(last.error, '');
        },
      );

      await t.test(
        'A stopped node saves nothing of an aborted step',
        async () => {
          await self.save(blank);
          const aborted = async () => {
            throw new Error('Aborted');
          };
          const restore = patch(chain, { verify: aborted });
          self.stopped = true;
          try {
            const delay = await self.advance();
            node.assert.strictEqual(delay, config.periods.retry);
          } finally {
            self.stopped = false;
            restore();
          }
          node.assert.strictEqual((await self.checkOf()).current, null);
        },
      );

      await t.test('The admin devices give the keys', async () => {
        const chief = await kit.user('periods-chief');
        await kit.add(chief, 'b');
        const { administrators } = config.admission;
        administrators.push(chief.userId);
        try {
          await self.loadAdmins();
          const first = self.admins.get(chief.userId);
          const named = (sign) => ({ ed25519: sign });
          node.assert.deepStrictEqual(self.adminKeys().at(-1), named(first));
          await chief.handOver('b');
          chief.adminLabel = 'b';
          await kit.publish(chief);
          const record = await domain.accounts.recordOf(chief.userId);
          const { deviceId } = await kit.signer(chief, 'b');
          node.assert.strictEqual(record.admin, deviceId);
          const next = self.admins.get(chief.userId);
          const device = record.devices.find(
            (item) => item.deviceId === deviceId,
          );
          node.assert.strictEqual(next, device.sign);
          node.assert.notStrictEqual(next, first);
          const keys = self.adminKeys().map((key) => key.ed25519);
          node.assert.ok(keys.includes(next) && !keys.includes(first));
        } finally {
          administrators.splice(administrators.indexOf(chief.userId), 1);
          self.admins.delete(chief.userId);
        }
      });

      await t.test('A path fits one page of linked records', async () => {
        const { page } = config.periods;
        const { entryPath } = npm.globalstorage;
        const path = async (from, to = 11) =>
          entryPath(to, from).map((seq) => ({ seq }));
        const restore = patch(chain, { path, head: async () => ({ seq: 11 }) });
        config.periods.page = 2;
        try {
          const seen = [];
          let to;
          do {
            const { records } = ok(await self.path(client, { from: 1, to }));
            node.assert.strictEqual(records.length, 2);
            seen.push(records[0].seq);
            to = records.at(-1).seq;
          } while (to > 1);
          const expected = entryPath(11, 1).slice(0, -1);
          node.assert.deepStrictEqual(seen, [...expected]);
        } finally {
          config.periods.page = page;
          restore();
        }
      });

      await t.test('Only an admin device restarts and endorses', async () => {
        const { signRestart } = npm.globalstorage;
        const { periodHash, digest } = npm.globalstorage;
        const { signPrivate } = admin.devices.a.keys;
        const head = await chain.head();
        const { node: own } = chain.state();
        // Before any record a restart names the genesis of the node
        const genesis = () => digest('gs:period:genesis:2', [own]);
        const at = Date.now();
        const body = {
          node: own,
          seq: head?.seq ?? 0,
          hash: head === null ? await genesis() : await periodHash(head),
          reason: 'Restored from a copy',
          at,
        };
        const restart = await signRestart(body, signPrivate);
        const other = reader.devices.a.keys.signPrivate;
        const forged = await signRestart(body, other);
        isCode(await self.restart(client, { restart }), 'periods/forbidden');
        isCode(
          await self.restart(chief, { restart: forged }),
          'periods/untrusted',
        );
        const late = await signRestart(
          { ...body, at: at + 120000 },
          signPrivate,
        );
        isCode(await self.restart(chief, { restart: late }), 'periods/clock');
        const kept = new Map(self.admins);
        self.admins.clear();
        try {
          isCode(await self.restart(chief, { restart }), 'periods/admin');
        } finally {
          for (const [userId, key] of kept) self.admins.set(userId, key);
        }
        await self.keepStopped({ node: own, seq: body.seq + 1, end: at });
        const stopped = ok(await self.clock(chief));
        node.assert.strictEqual(stopped.stopped, true);
        node.assert.strictEqual(stopped.stoppedEnd, at);
        node.assert.strictEqual(
          ok(await self.restart(chief, { restart })),
          true,
        );
        const running = ok(await self.clock(chief));
        node.assert.strictEqual(running.stopped, false);
        node.assert.strictEqual(running.stoppedEnd, 0);
        const { restarts } = ok(await self.restarts(client));
        node.assert.deepStrictEqual(restarts.at(-1), restart);
        const again = ok(await self.restart(chief, { restart }));
        node.assert.strictEqual(again, true);
        const count = ok(await self.restarts(client)).restarts.length;
        node.assert.strictEqual(count, restarts.length);
        const early = await signRestart({ ...body, at: at - 1 }, signPrivate);
        isCode(await self.restart(chief, { restart: early }), 'periods/clock');

        // A signature of a key version the node signs with is in the test
        // of the node clock, where records close
        const signature = 'A'.repeat(86);
        const args = { version: 1, signature };
        isCode(await self.endorse(client, args), 'periods/forbidden');
        isCode(
          await self.endorse(chief, { version: 0, signature }),
          'periods/invalid',
        );
        const history = await chain.keyHistory();
        if (history === null) {
          isCode(await self.endorse(chief, args), 'periods/unknown');
        }
        self.admins.clear();
        try {
          isCode(await self.endorse(chief, args), 'periods/admin');
        } finally {
          for (const [userId, key] of kept) self.admins.set(userId, key);
        }

        const time = Date.now();
        isCode(await self.confirm(chief, {}), 'periods/invalid');
        isCode(
          await self.confirm(chief, { time: time + 120000 }),
          'periods/clock',
        );
        isCode(await self.confirm(client, { time }), 'periods/forbidden');
        ok(await self.confirm(chief, { time }));
      });

      await t.test('The key history is the one of the periods', async () => {
        const { verifyNodeKeys } = npm.globalstorage;
        const history = ok(await self.key(client));
        const own = await chain.keyHistory();
        node.assert.strictEqual(history.node, chain.state().node);
        node.assert.deepStrictEqual(history.versions, own?.versions ?? []);
        if (own === null) return;
        const [kept] = own.versions;
        const trusted = { version: kept.version, publicKey: kept.publicKey };
        const check = await verifyNodeKeys(history, { trusted });
        node.assert.strictEqual(check.valid, true, check.reason);
      });

      await t.test(
        'Damage has a code of its own and reaches the administrators',
        async () => {
          const peer = await kit.user('periods-peer');
          const { scope } = await kit.direct(reader, peer);
          const coded = (message, code) =>
            Object.assign(new Error(message), { code });
          const damaged = coded(
            'Period hashes: list of tree leaf 3 is damaged',
            'ECORRUPT',
          );
          let thrown = damaged;
          const failing = {
            prove: async () => {
              throw thrown;
            },
          };
          const { logOf } = domain.chats;
          const restore = patch(domain.chats, {
            logOf: (name) => (name === scope ? failing : logOf(name)),
          });
          const args = { chat: scope, seq: 1 };
          try {
            isCode(await self.prove(client, args), 'periods/damaged');
            isCode(await self.prove(client, args), 'periods/damaged');
            const { damage } = ok(await self.check(chief));
            const found = damage.filter((item) => item.scope === scope);
            node.assert.strictEqual(found.length, 1);
            const { at, ...problem } = found[0];
            node.assert.ok(at > 0);
            node.assert.deepStrictEqual(JSON.parse(JSON.stringify(problem)), {
              period: -1,
              entity: 'chat-entry',
              scope,
              seq: 1,
              id: '',
              reason: damaged.message,
            });
            isCode(await self.check(client), 'periods/forbidden');
            thrown = coded('Disk is gone', 'EIO');
            isCode(await self.prove(client, args), 'periods/invalid');
            const later = ok(await self.check(chief)).damage;
            node.assert.strictEqual(later.length, damage.length);
          } finally {
            restore();
            const { products } = db.globalstorage;
            const local = { sync: 'local' };
            const items = { items: [] };
            await products.set(
              'period-check',
              'local:periods',
              'damage',
              items,
              local,
            );
          }
        },
      );
    } finally {
      config.periods.lists = lists;
      self.begin();
    }
  },
});
