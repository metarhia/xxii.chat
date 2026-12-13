({
  name: 'Hosted record identity test',
  options: {},

  async run(t) {
    const { storage, productId, chat } = db.globalstorage;
    const entity = 'chat';
    const scope = domain.hosting.scope(entity, chat.GENERAL);
    const id = productId(entity, scope, chat.GENERAL);
    const stored = await storage.readRecord(id);
    const { data } = stored;
    const meta = { id, entity, scope };
    const valid = (record, fields = data) =>
      domain.hosting.validateRecord(record, fields);

    await t.test('The stored channel record is valid', async () => {
      node.assert.strictEqual(await valid(meta), true);
    });

    await t.test('An id of another scope or entity is refused', async () => {
      const other = domain.hosting.scope(entity, 'other');
      for (const forged of [
        productId(entity, other, chat.GENERAL),
        productId('feed', scope, chat.GENERAL),
        productId('message', scope, chat.GENERAL),
      ]) {
        node.assert.strictEqual(await valid({ ...meta, id: forged }), false);
        const write = await domain.hosting.validateWrite(
          { ...meta, id: forged },
          data,
          null,
          true,
        );
        node.assert.strictEqual(write, false);
      }
    });

    await t.test('Bare, bracketed and UUID ids are refused', async () => {
      for (const forged of [
        chat.GENERAL,
        `[${chat.GENERAL}`,
        JSON.stringify([entity, scope, chat.GENERAL], null, 1),
        `${id} `,
        node.crypto.randomUUID(),
      ]) {
        node.assert.strictEqual(await valid({ ...meta, id: forged }), false);
      }
    });

    await t.test('An external id that does not match is refused', async () => {
      for (const externalId of ['', 'other', 'g'.repeat(2048), undefined]) {
        const fields = { ...data, externalId };
        node.assert.strictEqual(await valid(meta, fields), false);
      }
      node.assert.strictEqual(await valid(meta, null), false);
    });

    await t.test('A target over 128 characters is refused', async () => {
      const message = 'message';
      const fields = {
        author: 'a'.repeat(64),
        chat: chat.GENERAL,
        content: 'hi',
        timestamp: 1,
      };
      for (const [size, expected] of [
        [128, true],
        [129, false],
      ]) {
        const externalId = 'm'.repeat(size);
        const record = {
          id: productId(message, scope, externalId),
          entity: message,
          scope,
        };
        const result = await valid(record, { ...fields, externalId });
        node.assert.strictEqual(result, expected);
      }
    });
  },
});
