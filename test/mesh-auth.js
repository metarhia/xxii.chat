'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const harness = require('./harness.js');
const { launch, startCallServer, openPerson, stopServer } = harness;
const { ORIGIN, establishDirect, reservePort } = harness;
const { CALL_FLAGS, JOIN, JOINED, front } = harness;
const { READY } = require('./fixtures/multi-device/pairing-kit.js');

const person = async (t, browser) => {
  const tab = await openPerson(t, browser);
  const run = (body) => harness.run(browser, tab, body);
  const wait = (body, timeoutMs = 30000) =>
    harness.wait(browser, tab, body, timeoutMs);
  await wait(READY, 60000);
  const identity = await run(`return await app.identity.identity();`);
  return { peer: identity.deviceId, tab, run, wait, identity };
};

const authenticated = (
  other,
) => `const link = app.mesh.links.get('${other.peer}');
  const found = link?.principal;
  return Boolean(link?.connected && found &&
    found.deviceId === '${other.identity.deviceId}' &&
    found.userId === '${other.identity.userId}');`;

const attachText = ({ name, text, size, message }) => `
  const marker = ${JSON.stringify(text)};
  const padding = new Uint8Array(${size} - marker.length);
  const file = new File([marker, padding], ${JSON.stringify(name)}, {
    type: 'text/plain',
  });
  const selection = new DataTransfer();
  selection.items.add(file);
  const input = chatComposer.querySelector('input[type="file"]');
  input.files = selection.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  chatComposer.input.value = ${JSON.stringify(message)};
  chatComposer.input.dispatchEvent(new Event('input', { bubbles: true }));
  chatComposer.querySelector('#send-btn').click();
  return true;`;

const listedFile = (pair, name) => `const { items } =
  await app.api.protectedfiles.list({ conversation: '${pair}' });
  return items.find(({ name }) => name === ${JSON.stringify(name)});`;

const attachedFile = (name) => `const file =
  [...app.view.attachments.values()].flat()
    .find((item) => item.name === ${JSON.stringify(name)});`;

const readRange = (pair, name, end) => `${attachedFile(name)}
  const { url } = await app.api.protectedfiles.url({
    fileId: file.fileId, conversation: '${pair}',
  });
  const fetched = await fetch(url, { headers: { Range: 'bytes=0-${end}' } });
  return {
    url, status: fetched.status, range: fetched.headers.get('Content-Range'),
    text: await fetched.text(),
  };`;

const hears = (id, remote) => `const session = app.callSession;
  if (session?.call !== ${JSON.stringify(id)} || session.phase !== 'joined') {
    return false;
  }
  const audio = session.receiver(${JSON.stringify(remote)}, 'mic');
  if (!audio) return false;
  const stats = await audio.getStats();
  return [...stats.values()].some((row) =>
    row.type === 'inbound-rtp' && row.bytesReceived > 0);`;

test(
  'devices authenticate over WebRTC and strangers get no pair data',
  { timeout: 280000 },
  async (t) => {
    const server = await startCallServer(t, {
      XXII_PERSIST_PRIVATE_CIPHERTEXT: '0',
    });
    const browser = await launch(t, []);
    const people = [];
    for (let i = 0; i < 3; i++) people.push(await person(t, browser));
    people.sort((left, right) => left.peer.localeCompare(right.peer));
    const [ada, bob, eve] = people;
    assert.notEqual(ada.identity.userId, bob.identity.userId);

    await t.test('every link carries the verified remote device', async () => {
      for (const one of people) {
        for (const other of people) {
          if (one === other) continue;
          await one.wait(authenticated(other), 60000);
        }
      }
      const found = await ada.run(
        `return app.mesh.links.get('${bob.peer}').principal;`,
      );
      assert.equal(found.role, 'peer');
      assert.ok(found.perms.includes('read-direct'));
      const session = (side, other) =>
        side.run(`return app.mesh.links.get('${other.peer}').principal
          .sessionId;`);
      const left = await session(ada, bob);
      assert.match(left, /^[\w-]{16,}$/);
      assert.equal(await session(bob, ada), left);
    });

    const secret = 'secret direct over authenticated rtc';
    const text = 'private bytes for bob';
    const name = 'secret.txt';
    const pair = await establishDirect(browser, ada.tab, bob.tab);
    let manifest;
    let address;

    await t.test(
      'a protected message and file reach the peer without the relay',
      async () => {
        await stopServer(server);
        await ada.wait('return !app.connected;');
        await bob.wait('return !app.connected;');
        await ada.run(`
        app.syncUsername('ada');
        app.selectChat('${pair}'); return true;`);
        await ada.wait(`return app.chat === '${pair}' &&
          app.directs.has('${pair}');`);
        await ada.run(
          attachText({ name, text, size: 512 * 1024, message: secret }),
        );
        await bob.wait(
          `const direct = app.directs.get('${pair}');
        if (!direct) return false;
        return [...direct.replica.keys('message')].some((key) =>
          direct.replica.get(key).content === ${JSON.stringify(secret)});\n`,
          60000,
        );
        const stored = await ada.run(listedFile(pair, name));
        assert.equal(stored.complete, true);
        assert.match(stored.manifestId, /^[0-9a-f]{64}$/);
        manifest = stored.manifestId;
        await bob.run(`app.selectChat('${pair}'); return true;`);
        await bob.wait(`${attachedFile(name)} return Boolean(file);`);
        const reply = await bob.run(readRange(pair, name, text.length - 1));
        address = reply.url;
        assert.deepEqual(
          { status: reply.status, text: reply.text },
          {
            status: 206,
            text,
          },
        );
      },
    );

    await t.test('a third party cannot read the pair replica', async () => {
      assert.match(manifest, /^[0-9a-f]{64}$/);
      const probe = `const link = app.mesh.links.get('${ada.peer}');
        const api = link.remoteApi;
        const scope = 'direct:${pair}';
        const id = '${manifest}';
        const have = await api.peerfiles.have({ scope, ids: [id] });
        const grant = await api.peertransfer.request({
          method: 'open', args: { kind: 'protected', scope, id },
        });
        const exposed = typeof api.direct;
        return { have: have.ids, grant, exposed };`;
      const result = await eve.run(probe);
      assert.deepEqual(result.have, []);
      assert.equal(result.grant, null);
      const denied = await eve.run(`const response =
        await fetch(${JSON.stringify(address)});
        return response.status;`);
      assert.equal(denied, 404);
      const query = await eve.run(`
        return app.api.direct.query({ conversation: '${pair}' })
          .then(() => 'served', (error) => error.message);`);
      assert.equal(query, 'direct/closed');
      assert.equal(result.exposed, 'undefined');
      const own = await eve.run(
        `return app.directs.has('${pair}') ||
          [...app.directs.keys()].some((key) => key === '${pair}');`,
      );
      assert.equal(own, false);
      const leaked = await eve.run(
        `const replicas = [app.replica, ...[...app.directs.values()]
          .map((direct) => direct.replica)];
        return replicas.some((replica) =>
          [...replica.keys('message')].some((key) =>
            replica.get(key).content === ${JSON.stringify(secret)}));`,
      );
      assert.equal(leaked, false);
    });
  },
);

test(
  'authorized devices exchange private state across selected nodes',
  { timeout: 240000 },
  async (t) => {
    await startCallServer(t, { XXII_PERSIST_PRIVATE_CIPHERTEXT: '0' });
    const port = await reservePort();
    const endpoint = `http://127.0.0.1:${port}`;
    await startCallServer(t, {
      XXII_PORT: port,
      XXII_ICE_PORT: await reservePort(),
      XXII_NODE_ORIGIN: endpoint,
      XXII_PERSIST_PRIVATE_CIPHERTEXT: '0',
    });
    const browser = await launch(t, CALL_FLAGS);
    const first = await person(t, browser);
    const second = await person(t, browser);
    await first.wait(authenticated(second), 60000);
    await second.wait(authenticated(first), 60000);
    const pair = await establishDirect(browser, first.tab, second.tab);
    const selected = JSON.stringify(endpoint);
    const initial = await second.run(`return app.api.uplink.state();`);
    assert.equal(initial.endpoint, ORIGIN);
    await assert.rejects(
      second.run(`return app.api.uplink.switch({ endpoint: ${selected} });`),
      /confirm the node switch/i,
    );
    assert.deepEqual(
      await second.run(`return app.api.uplink.state();`),
      initial,
    );
    const next = await second.run(`return app.api.uplink.switch({
      endpoint: ${selected}, approved: true,
    });`);
    assert.deepEqual(next, { endpoint, parent: null, status: 'ready' });
    assert.equal(
      await second.run('return app.userId;'),
      second.identity.userId,
    );
    assert.equal(await second.run('return app.deviceId;'), second.peer);

    await second.wait(
      `const entries = await app.api.presence.list();
      return entries.some(({ peer, status }) =>
        peer === '${second.peer}' && status !== 'offline') &&
        !entries.some(({ peer }) => peer === '${first.peer}');`,
      30000,
    );
    await first.wait(
      `return !app.mesh.peers.has('${second.peer}') ||
      app.mesh.peers.get('${second.peer}').status === 'offline';`,
      30000,
    );
    await first.run(`app.mesh.dropDevice('${second.peer}'); return true;`);
    await second.wait(
      `return !app.mesh.links.get('${first.peer}')?.connected;`,
    );
    await first.run(`await app.mesh.connectKnown({
      device: '${second.peer}', endpoint: ${selected},
    }); return true;`);
    await first.wait(authenticated(second), 60000);
    await second.wait(authenticated(first), 60000);
    assert.equal(
      (await first.run(`return app.api.uplink.state();`)).endpoint,
      ORIGIN,
    );
    assert.equal(
      (await second.run(`return app.api.uplink.state();`)).endpoint,
      endpoint,
    );

    const secret = 'a private message across separately selected nodes';
    const posted = await first.run(`return app.api.direct.post({
      conversation: '${pair}', id: 'cross-node',
      fields: { chat: '${pair}', author: app.userId,
        content: ${JSON.stringify(secret)}, timestamp: Date.now() },
    });`);
    assert.equal(posted.state, 'committed');
    await second.wait(
      `const read = await app.api.direct.query({
      conversation: '${pair}', target: 'cross-node',
    }); return read.items[0]?.value?.content === ${JSON.stringify(secret)};`,
      60000,
    );

    for (const [side, nick] of [
      [first, 'ada'],
      [second, 'bob'],
    ]) {
      await side.run(`app.syncUsername('${nick}'); app.selectChat('${pair}');`);
      await side.wait(
        `return app.chat === '${pair}' && app.directs.has('${pair}');`,
      );
    }
    await t.test(
      'the peer reads a native protected attachment by range',
      async () => {
        const name = 'cross-node.txt';
        const text = 'private file bytes across the two nodes';
        const size = 16 * 1024;
        await first.run(
          attachText({ name, text, size, message: 'a protected file' }),
        );
        await second.wait(`${attachedFile(name)} return Boolean(file);`, 45000);
        const stored = await first.run(listedFile(pair, name));
        assert.equal(stored.complete, true);
        assert.equal(stored.length, size);
        assert.match(stored.manifestId, /^[0-9a-f]{64}$/);
        const part = await second.run(readRange(pair, name, text.length - 1));
        assert.match(part.url, /^\/protected-files\//);
        assert.equal(part.status, 206);
        assert.equal(part.range, `bytes 0-${text.length - 1}/${size}`);
        assert.equal(part.text, text);
      },
    );

    await t.test(
      'the private call joins and carries audio on the same nodes',
      async () => {
        await front(browser, first.tab);
        const host =
          await first.run(`await app.startCall('${pair}', { camera: false });
        const session = app.callSession;
        return { id: session.call, endpoint: session.endpoint,
          routed: session.api !== app.api };`);
        assert.equal(host.routed, true);
        await first.run(JOIN);
        await first.wait(JOINED);
        await front(browser, second.tab);
        const answer = '#incoming-call [data-action="audio"]';
        await second.wait(`return app.ring.call === '${host.id}' &&
        Boolean(document.querySelector(${JSON.stringify(answer)}));`);
        await second.run(
          `document.querySelector(${JSON.stringify(answer)}).click();`,
        );
        await second.wait(`return Boolean(document.querySelector(
        '#prejoin [data-action="join"]'));`);
        await second.run(JOIN);
        await second.wait(JOINED);
        const guest = await second.run('return app.callSession.endpoint;');
        await first.wait(hears(host.id, guest), 45000);
        await second.wait(hears(host.id, host.endpoint), 45000);
        await second.run('await app.closeCall();');
        await first.run('await app.closeCall();');
      },
    );

    assert.equal(
      (await first.run('return app.api.uplink.state();')).endpoint,
      ORIGIN,
    );
    assert.equal(
      (await second.run('return app.api.uplink.state();')).endpoint,
      endpoint,
    );
  },
);
