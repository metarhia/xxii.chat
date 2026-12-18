({
  name: 'Account list fixtures test',
  options: {},

  async run(t) {
    const root = process.cwd();
    const fixture = node.path.join(
      root,
      'test/fixtures/multi-device/list-entry.json',
    );
    const data = JSON.parse(await node.fsp.readFile(fixture, 'utf8'));
    const { alice, bob } = data;
    const service = domain.accounts;
    const { readEntry, verifyListEntry } = domain.chats.library().entry;
    const { checkKeys } = domain.chats.library().keys;

    const isCode = async (promise, code) => {
      const error = await promise.then(
        () => null,
        (failure) => failure,
      );
      node.assert.strictEqual(error?.code, code);
    };

    const accounts = new Map();
    for (const user of [alice, bob]) {
      const state = await service.check(user.texts);
      await service.found(state.userId, user.texts);
      accounts.set(state.userId, await service.recordOf(state.userId));
    }
    const records = [...accounts.values()];

    await t.test('The node founds the stored lists', async () => {
      for (const [i, user] of [alice, bob].entries()) {
        const record = records[i];
        const page = await service.logOf(record.userId).read({ limit: 16 });
        const texts = page.entries.map((entry) => entry.content.op);
        node.assert.strictEqual(texts.join(), user.texts.join());
        node.assert.strictEqual(record.seq, user.texts.length);
        const { ids } = await service.replay(null, user.texts, [1]);
        node.assert.strictEqual(record.head, ids.at(-1));
      }
    });

    await t.test('Stored entries verify against node records', async () => {
      const keys = readEntry(data.keys);
      const message = readEntry(data.message);
      const author = accounts.get(keys.header.userId);
      node.assert.ok(await verifyListEntry(keys, author));
      node.assert.ok(await verifyListEntry(message, author));
      node.assert.strictEqual(message.header.key, keys.body.commit);
      const members = records.map((record) => record.userId);
      const numbers = new Map(
        records.map((record) => [record.userId, record.number]),
      );
      checkKeys(keys.body, { members, numbers });
      const other = records.find((record) => record !== author);
      await isCode(verifyListEntry(keys, other), 'entry/unknown-sender');
      const raised = new Map([...numbers].map(([id, n]) => [id, n + 1]));
      node.assert.throws(
        () => checkKeys(keys.body, { members, numbers: raised }),
        { code: 'keys/members' },
      );
    });
  },
});
