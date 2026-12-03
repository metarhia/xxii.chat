'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

const harness = require('./harness.js');
const kit = require('./fixtures/multi-device/pairing-kit.js');

const { launch, startCallServer, openPerson } = harness;
const { READY, DIALOG, click } = kit;
const { approve, isUser, isUpstream, userOf } = kit;

const SECRET = 'a private sentence that only devices may read';
const PERSONAL_READY = `const state = await app.api.personal.state();
  return state.state === 'ready' && state.keys.keys > 0;`;

const filesOf = async (directory) => {
  const found = [];
  const names = await fs.readdir(directory, { recursive: true });
  for (const name of names) {
    const file = path.join(directory, name);
    const stat = await fs.stat(file);
    if (stat.isFile()) found.push(file);
  }
  return found;
};

const installation = async (t, browser) => {
  const tab = await openPerson(t, browser);
  return {
    run: (body) => harness.run(browser, tab, body),
    wait: (body, ms = 30000) => harness.wait(browser, tab, body, ms),
  };
};

const link = async (admin, joiner, before) => {
  await admin.wait(READY, 60000);
  await admin.wait(PERSONAL_READY, 60000);
  await admin.run(`app.openPairing('link'); return true;`);
  await admin.run(click('[data-act="invite-link"]'));
  await admin.wait(`return ${DIALOG}.querySelector('[data-p="link"]')
    ?.value.includes('#pair=');`);
  const text = await admin.run(
    `return ${DIALOG}.querySelector('[data-p="link"]').value;`,
  );
  await joiner.wait(READY, 60000);
  await joiner.run(`app.openPairing('join', ${JSON.stringify(text)});
    return true;`);
  await joiner.wait(`return ${DIALOG}?.isOpen === true;`);
  await joiner.run(`
    ${DIALOG}.querySelector('input[value="replace"]').click();
    return true;`);
  await joiner.run(click('[data-act="join"]'));
  await approve(joiner, admin);
  await approve(admin, joiner);
  const { userId } = before;
  await joiner.wait(isUser(userId), 60000);
  await joiner.wait(isUpstream(userId), 60000);
  await admin.wait(
    `return (await app.api.identity.membership()).devices.length === 2;`,
  );
};

const idOf = (target) => `saved-messages:${target}`;

const note = (side, target, text) =>
  side.run(`return app.api.personal.mutate({
    entity: 'saved-messages', target: ${JSON.stringify(idOf(target))},
    fields: { on: true, key: ${JSON.stringify(target)},
      text: ${JSON.stringify(text)} } });`);

const seen = (target, text) =>
  `const read = await app.api.personal.query({
    target: ${JSON.stringify(idOf(target))} });
  return read.items[0]?.value?.text === ${JSON.stringify(text)};`;

test(
  'a personal record written on one device appears on the other',
  { timeout: 580000 },
  async (t) => {
    const server = await startCallServer(t, {
      XXII_PERSIST_PRIVATE_CIPHERTEXT: '1',
    });
    const browser = await launch(t, []);
    const admin = await installation(t, browser);
    const joiner = await installation(t, browser);
    await admin.wait(READY, 60000);
    const before = await userOf(admin);
    await admin.run(`app.mesh.stop(); return true;`);
    await link(admin, joiner, before);
    await joiner.run(`app.mesh.stop(); return true;`);
    const written = new Set();

    await t.test('the joined device receives the personal key', async () => {
      try {
        await joiner.wait(PERSONAL_READY, 90000);
      } catch (error) {
        const states = await Promise.all([
          admin.run(`return app.api.personal.state();`),
          joiner.run(`return app.api.personal.state();`),
        ]);
        error.message += ` ${JSON.stringify(states)}`;
        throw error;
      }
      const state = await joiner.run(`return app.api.personal.state();`);
      assert.equal(state.userId, before.userId);
      assert.equal(state.state, 'ready');
    });

    await t.test('a record travels through the server store', async () => {
      const done = await note(admin, 'n1', SECRET);
      assert.equal(done.state, 'committed');
      written.add(done.opId);
      await joiner.wait(seen('n1', SECRET), 90000);
      const reply = await note(joiner, 'n2', 'written on the second device');
      assert.equal(reply.state, 'committed');
      written.add(reply.opId);
      await admin.wait(seen('n2', 'written on the second device'), 90000);
      for (const side of [admin, joiner]) {
        await side.wait(
          `const state = await app.api.personal.state();
          return state.sync?.state === 'idle' && state.cursor >= 2 &&
            state.applied >= 2 && app.mesh.reachable().length === 0;`,
          60000,
        );
      }
    });

    await t.test('the server holds no plaintext of the record', async () => {
      const root = server.xxiiData;
      const files = await filesOf(root);
      const records = path.join(root, 'globalstorage', 'records') + path.sep;
      const stored = new Set();
      const { readOperation } =
        await import('../application/static/protected-operation.js');
      for (const file of files) {
        const text = await fs.readFile(file, 'utf8');
        assert.equal(text.includes(SECRET), false, file);
        assert.equal(text.includes('written on the second'), false, file);
        if (!file.startsWith(records)) continue;
        const record = JSON.parse(text);
        if (record.entity !== 'opaque-operation') continue;
        const sealed = record.state.text.$lww.value;
        stored.add(readOperation(sealed).header.opId);
      }
      assert.equal(written.size, 2);
      for (const id of written) assert.ok(stored.has(id), id);
    });

    await t.test('the local replica is plaintext in OPFS', async () => {
      const plain = await admin.run(`const root = await
        navigator.storage.getDirectory();
        const storage = await root.getDirectoryHandle('xxii-storage');
        const records = await storage.getDirectoryHandle('records');
        for await (const first of records.values()) {
          for await (const second of first.values()) {
            for await (const handle of second.values()) {
              const data = JSON.parse(await (await handle.getFile()).text());
              if (data.entity === 'saved-messages' &&
                data.state.text?.$lww?.value === ${JSON.stringify(SECRET)}) {
                return true;
              }
            }
          }
        }
        return false;`);
      assert.equal(plain, true);
    });
  },
);
