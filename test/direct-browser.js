'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

const harness = require('./harness.js');
const kit = require('./fixtures/multi-device/pairing-kit.js');

const { ORIGIN, launch, startCallServer } = harness;
const { READY, DIALOG, installation, click } = kit;
const { approve, isUser, isUpstream, userOf } = kit;

const PEERS = [
  '00000000-0000-4000-8000-0000000000d1',
  '00000000-0000-4000-8000-0000000000d2',
  '00000000-0000-4000-8000-0000000000d3',
  '00000000-0000-4000-8000-0000000000d4',
];
const SECRET = 'a private sentence for bob and his devices';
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

const link = async (a, b, before) => {
  const admin = await a.open(`${ORIGIN}/`);
  await admin.wait(READY, 60000);
  await admin.wait(PERSONAL_READY, 60000);
  await admin.run(`app.openPairing('link'); return true;`);
  await admin.run(click('[data-act="invite-link"]'));
  await admin.wait(`return ${DIALOG}.querySelector('[data-p="link"]')
    ?.value.includes('#pair=');`);
  const text = await admin.run(
    `return ${DIALOG}.querySelector('[data-p="link"]').value;`,
  );
  const joiner = await b.open(text);
  await joiner.wait(READY, 60000);
  await joiner.wait(`return ${DIALOG}?.isOpen === true;`);
  await joiner.run(`
    ${DIALOG}.querySelector('input[value="replace"]').click();
    return true;`);
  await joiner.run(click('[data-act="join"]'));
  await approve(joiner, admin);
  await approve(admin, joiner);
  await joiner.wait(isUser(before.userId), 60000);
  await joiner.wait(isUpstream(before.userId), 60000);
  await joiner.wait(PERSONAL_READY, 90000);
  return { admin, joiner };
};

const conversationOpen = `const list = await app.api.direct.list();
  return list.length === 1 && list[0].state === 'open' && list[0].keys >= 2;`;

const messageIs = (id, text) =>
  `const read = await app.api.direct.query({
    peer: PEER, target: ${JSON.stringify(id)} });
  return read.items[0]?.value?.content === ${JSON.stringify(text)};`;

const withPeer = (peer, body) =>
  `const PEER = ${JSON.stringify(peer)};\n${body}`;

test(
  'a message from one phone reaches every device of both users',
  { timeout: 880000 },
  async (t) => {
    const server = await startCallServer(t, {
      XXII_PERSIST_PRIVATE_CIPHERTEXT: '1',
    });
    const browser = await launch(t, []);
    const laptopA = await installation(t, browser, PEERS[0]);
    const phoneA = await installation(t, browser, PEERS[1]);
    const laptopB = await installation(t, browser, PEERS[2]);
    const phoneB = await installation(t, browser, PEERS[3]);
    const startA = await laptopA.open(`${ORIGIN}/`);
    await startA.wait(READY, 60000);
    const alice = await userOf(startA);
    const startB = await laptopB.open(`${ORIGIN}/`);
    await startB.wait(READY, 60000);
    const bob = await userOf(startB);
    assert.notEqual(alice.userId, bob.userId);
    const pairA = await link(laptopA, phoneA, alice);
    const pairB = await link(laptopB, phoneB, bob);
    const sides = [pairA.admin, pairA.joiner, pairB.admin, pairB.joiner];
    const other = (side) =>
      side === pairA.admin || side === pairA.joiner ? bob : alice;

    await t.test(
      'unknown private chats cannot use public or legacy storage',
      async () => {
        const result = await pairA.admin.run(`
        const { pairOf } = await import('/pair.js');
        const own = pairOf(app.userId, 'f'.repeat(64));
        const other = pairOf('c'.repeat(64), 'd'.repeat(64));
        const denials = await Promise.all([own, other].map(async (chat) => {
          try {
            await app.writeMessage(chat, 'do not publish', '', []);
            return false;
          } catch {
            return app.replicaOf(chat) === null;
          }
        }));
        const refused = denials.every(Boolean);
        const legacy = typeof app.api.chat.openDirect !== 'function';
        const leaked = [...app.replica.keys('message')]
          .some((id) => app.replica.get(id).content === 'do not publish');
        return { refused, legacy, leaked };`);
        assert.deepEqual(result, {
          refused: true,
          legacy: true,
          leaked: false,
        });
      },
    );

    await t.test(
      'the request is accepted on a device of the peer',
      async () => {
        const asked = await pairA.admin.run(
          `return app.api.direct.request({ peer: '${bob.userId}' });`,
        );
        assert.equal(asked.state, 'requested');
        await pairB.joiner.wait(
          `const list = await app.api.direct.list();
        return list.some((item) => item.state === 'incoming');`,
          90000,
        );
        await pairB.joiner.run(
          `return app.api.direct.accept({ peer: '${alice.userId}' });`,
        );
        for (const side of sides) {
          try {
            await side.wait(conversationOpen, 120000);
          } catch (error) {
            const states = await Promise.all(
              sides.map((item) => item.run('return app.api.direct.state();')),
            );
            error.message += ` ${JSON.stringify(states)}`;
            throw error;
          }
        }
      },
    );

    let posted;
    await t.test(
      'a message from a phone appears on three other devices',
      async () => {
        const sent = await pairA.joiner.run(`return app.api.direct.post({
        peer: '${bob.userId}', id: 'm1',
        fields: { chat: 'c', author: '${alice.userId}',
          content: ${JSON.stringify(SECRET)}, timestamp: 1 } });`);
        assert.equal(sent.state, 'committed');
        posted = sent.opId;
        for (const side of sides) {
          await side.wait(
            withPeer(other(side).userId, messageIs('m1', SECRET)),
            120000,
          );
        }
        await pairA.joiner.wait(
          `const found = await app.api.direct.delivery({
          peer: '${bob.userId}', opIds: ['${sent.opId}'] });
        return found['${sent.opId}'] === 'delivered';`,
          120000,
        );
      },
    );

    await t.test('the server files hold no plaintext', async () => {
      const root = server.xxiiData;
      const files = await filesOf(root);
      const records = path.join(root, 'globalstorage', 'records') + path.sep;
      const { readOperation } =
        await import('../application/static/protected-operation.js');
      let stored = false;
      for (const file of files) {
        const text = await fs.readFile(file, 'latin1');
        assert.equal(text.includes(SECRET), false, file);
        if (!file.startsWith(records)) continue;
        const record = JSON.parse(text);
        if (record.entity !== 'opaque-operation') continue;
        const sealed = record.state.text.$lww.value;
        if (readOperation(sealed).header.opId === posted) stored = true;
      }
      assert.equal(stored, true, 'the submitted operation was sealed at rest');
    });
  },
);
