'use strict';

const { test } = require('node:test');
const { X509Certificate, createHash } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const assert = require('node:assert/strict');

const harness = require('./harness.js');
const { launch, startCallServer, openPerson, stopServer } = harness;
const { fixture } = require('./recording-edit-fixture.js');
const { secureNode } = require('./fixtures/two-nodes.js');
const { CALL_FLAGS, JOIN, JOINED, front } = harness;
const { READY } = require('./fixtures/multi-device/pairing-kit.js');

const WAIT_MS = 90000;
const TEST_MS = 600000;
const LOCAL = [
  '--disable-background-networking',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
];

const openNode = async (t, browser, url) => {
  const context = await harness.newContext(t, browser);
  const { sessionId } = await harness.openTab(browser, context);
  await browser.request('Page.navigate', { url }, sessionId);
  await harness.waitHref(browser, sessionId, url);
  await harness.untilLoaded(browser, sessionId);
  await harness.wait(
    browser,
    sessionId,
    'return !!app.api?.admission;',
    WAIT_MS,
  );
  await harness.acceptPerson(browser, sessionId);
  return sessionId;
};

const person = async (t, browser, url) => {
  const tab = url
    ? await openNode(t, browser, url)
    : await openPerson(t, browser);
  const run = (body) => harness.run(browser, tab, body);
  const wait = (body, ms = WAIT_MS) => harness.wait(browser, tab, body, ms);
  await wait(READY);
  const identity = await run(`return await app.identity.identity();`);
  return { browser, peer: identity.deviceId, tab, run, wait, identity };
};

const authenticated = (
  other,
) => `const link = app.mesh.links.get('${other.peer}');
  const found = link?.principal;
  return Boolean(link?.connected && found &&
    found.deviceId === '${other.identity.deviceId}' &&
    found.userId === '${other.identity.userId}');`;

const connectPair = async (first, second, target) => {
  let args = target;
  if (!args) {
    const { link } = await second.run('return app.api.direct.invite();');
    args = { link };
  }
  const request = await first.run(
    `return app.api.direct.request(${JSON.stringify(args)});`,
  );
  const pair = request.conversation;
  await second.wait(`return (await app.api.direct.list()).some(
    item => item.conversation === '${pair}' && item.state === 'incoming');`);
  await second.run(
    `return app.api.direct.accept({ conversation: '${pair}' });`,
  );
  for (const side of [first, second]) {
    await side.wait(`return (await app.api.direct.list()).some(
      item => item.conversation === '${pair}' &&
        item.state === 'open' && item.sent);`);
  }
  await first.wait(authenticated(second));
  await second.wait(authenticated(first));
  return pair;
};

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

const pageOf = (pair) => `const { items } =
  await app.api.chat.page({ chat: 'direct:${pair}' });`;

const sentFile = (pair, name) => `${pageOf(pair)}
  const files = items.flatMap((item) =>
    (item.body?.files ?? []).map((file) => ({ ...file, op: item.opId })));
  return files.find(({ name }) => name === ${JSON.stringify(name)}) ?? null;`;

const confirmed = (pair, content) => `${pageOf(pair)}
  return items.some((item) => item.status === 'confirmed' &&
    item.body?.content === ${JSON.stringify(content)});`;

const urlOf = ({ blob, name, mime, op }, pair) => {
  const query = new URLSearchParams({ chat: `direct:${pair}`, type: mime, op });
  return `/protected-files/${blob}/${encodeURIComponent(name)}?${query}`;
};

const readRange = (url, end) => `
  const fetched = await fetch(${JSON.stringify(url)},
    { headers: { Range: 'bytes=0-${end}' } });
  return {
    status: fetched.status, range: fetched.headers.get('Content-Range'),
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
  { timeout: TEST_MS },
  async (t) => {
    const server = await startCallServer(t);
    const browser = await launch(t, LOCAL);
    const other = await launch(t, LOCAL);
    const people = [await person(t, browser), await person(t, other)];
    people.sort((left, right) => left.peer.localeCompare(right.peer));
    const [ada, bob] = people;
    const eve = await person(t, browser);
    people.push(eve);
    for (const side of [ada, bob]) await front(side.browser, side.tab);
    assert.notEqual(ada.identity.userId, bob.identity.userId);

    const pair = await connectPair(ada, bob, { peer: bob.identity.userId });

    await t.test('a direct chat links its devices, nobody else', async () => {
      await ada.wait(authenticated(bob));
      await bob.wait(authenticated(ada));
      const found = await ada.run(
        `return app.mesh.links.get('${bob.peer}').principal;`,
      );
      assert.equal(found.kind, 'full');
      assert.equal(found.scope, `direct:${pair}`);
      const session = (side, other) =>
        side.run(`return app.mesh.links.get('${other.peer}').principal
          .sessionId;`);
      const left = await session(ada, bob);
      assert.match(left, /^[\w-]{16,}$/);
      assert.equal(await session(bob, ada), left);
      for (const side of people) {
        const others = await side.run(`return [...app.mesh.links.keys()];`);
        const expected = side === eve ? [] : [ada.peer, bob.peer];
        const allowed = expected.filter((peer) => peer !== side.peer);
        assert.deepEqual(others, allowed);
      }
    });

    const secret = 'secret direct over authenticated rtc';
    const text = 'private bytes for bob';
    const name = 'secret.txt';
    const sides = [ada, bob];
    const hash = `const hash = async (blob) => {
      const data = await blob.arrayBuffer();
      return [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))];
    };`;
    const put = (side, nick) =>
      side.run(`
      const chat = 'direct:${pair}';
      const mime = 'video/mp4';
      const keys = ${nick === 'ada' ? 2000 : 1000};
      const clip = await (${fixture})(mime, true, false, keys);
      const file = new File([clip], '${nick}.mp4', { type: mime });
      const files = [await app.holdOne(file, chat)];
      const nick = '${nick}';
      const body = { nick, content: nick, timestamp: Date.now() };
      await app.api.chat.send({ chat, type: 'message', body, files });
      ${hash}
      return hash(clip);`);
    const digests = await Promise.all([put(ada, 'ada'), put(bob, 'bob')]);
    for (const side of sides) {
      await side.wait(confirmed(pair, 'ada'));
      await side.wait(confirmed(pair, 'bob'));
    }
    const clips = await Promise.all([
      ada.run(sentFile(pair, 'bob.mp4')),
      bob.run(sentFile(pair, 'ada.mp4')),
    ]);
    await ada.run(`
      const chat = 'direct:${pair}';
      const padding = new Uint8Array(${2 * 1024 * 1024 - text.length});
      const bytes = ['${text}', padding];
      const file = new File(bytes, '${name}', { type: 'text/plain' });
      const files = [await app.holdOne(file, chat)];
      const body = { nick: 'ada', content: '${secret}', timestamp: Date.now() };
      await app.api.chat.send({ chat, type: 'message', body, files });`);
    for (const side of sides) await side.wait(confirmed(pair, secret));
    const file = await bob.run(sentFile(pair, name));
    assert.equal(file.size, 2 * 1024 * 1024);
    const manifest = file.blob;
    const address = urlOf(file, pair);
    await stopServer(server);
    for (const side of sides) await side.wait('return !app.connected;');

    const hold = (side, url) =>
      side.run(`
      const { Metacom } = await import('/metacom.js');
      const gate = Promise.withResolvers();
      window.resume = gate.resolve;
      window.held = null;
      const remember = (frame) => {
        if (frame.method === 'readRanges') window.range = frame;
      };
      app.api.peertransfer.on('request', remember);
      const create = Metacom.prototype.createReadable;
      Metacom.prototype.createReadable = function(options) {
        const stream = create.call(this, options);
        if (!options?.protect) return stream;
        const read = stream.read.bind(stream);
        stream.read = async () => {
          const part = await read();
          if (part && stream.size > 1024 && !window.held) {
            window.held = stream.id;
            await gate.promise;
          }
          return part;
        };
        return stream;
      };
      ${hash}
      window.result = fetch('${url}').then((response) =>
        response.ok ? hash(response) : response.status
      ).catch(() => 0).finally(() => {
        Metacom.prototype.createReadable = create;
        app.api.peertransfer.off('request', remember);
      });`);

    await t.test('opposite video downloads cancel independently', async () => {
      await Promise.all(
        sides.map((side, i) => hold(side, urlOf(clips[i], pair))),
      );
      for (const side of sides) await side.wait('return window.held;', 10000);
      assert.match(await ada.run('return held;'), /^h:/);
      assert.match(await bob.run('return held;'), /^c:/);
      await ada.run('app.mesh.cancelTransfer(window.range); resume();');
      await bob.run('resume();');
      assert.equal(await ada.run('return result;'), 503);
      assert.deepEqual(await bob.run('return result;'), digests[0]);
      const retried = await ada.run(`
        const response = await fetch('${urlOf(clips[0], pair)}');
        ${hash}
        return hash(response);`);
      assert.deepEqual(retried, digests[1]);
    });

    await t.test('a peer serves a file range without the node', async () => {
      const reply = await bob.run(readRange(address, text.length - 1));
      assert.equal(reply.status, 206);
      assert.equal(reply.text, text);
    });

    await t.test('a disconnect interrupts the next range', async () => {
      await hold(bob, address);
      await bob.wait('return window.held;', 10000);
      await ada.run(`app.mesh.links.get('${bob.peer}').close();`);
      await bob.wait(`return !app.mesh.links.get('${ada.peer}')?.connected;`);
      const result = await bob.run('resume(); return result;');
      assert.ok(result === 0 || result === 503, JSON.stringify(result));
    });

    await t.test('a third party cannot read the pair replica', async () => {
      assert.match(manifest, /^[0-9a-f]{64}$/);
      const linked = `return app.mesh.links.has('${ada.peer}') ||
        app.mesh.links.has('${bob.peer}');`;
      assert.equal(await eve.run(linked), false);
      const denied = await eve.run(`const response =
        await fetch(${JSON.stringify(address)});
        return response.status;`);
      assert.equal(denied, 404);
      const own = await eve.run(`const list = await app.api.direct.list();
        return list.some((item) => item.conversation === '${pair}');`);
      assert.equal(own, false);
      const leaked = await eve.run(`return app.api.chat
        .page({ chat: 'direct:${pair}' })
        .then(({ items }) => items.some((item) =>
          item.body?.content === ${JSON.stringify(secret)}), () => false);`);
      assert.equal(leaked, false);
    });
  },
);

test(
  'authorized devices exchange private state across selected nodes',
  { timeout: TEST_MS },
  async (t) => {
    const { url: origin, disconnect } = await secureNode(t, harness);
    const { url: endpoint } = await secureNode(t, harness);
    const cert = await readFile('application/cert/default/cert.pem');
    const { publicKey } = new X509Certificate(cert);
    const der = publicKey.export({ type: 'spki', format: 'der' });
    const pin = createHash('sha256').update(der).digest('base64');
    const browser = await launch(t, [
      ...CALL_FLAGS,
      ...LOCAL,
      `--ignore-certificate-errors-spki-list=${pin}`,
    ]);
    const first = await person(t, browser, origin);
    const second = await person(t, browser, endpoint);
    const pair = await connectPair(first, second);

    const secret = 'a private message across separately selected nodes';
    const posted = await first.run(`return app.api.chat.send({
      chat: 'direct:${pair}', type: 'message',
      body: { content: ${JSON.stringify(secret)}, nick: 'ada',
        timestamp: Date.now() },
    });`);
    assert.match(posted.opId, /^[\w-]{22}$/);
    await t.test('the direct message gets a receipt', async () => {
      await first.wait(`${pageOf(pair)}
      return items.some(item => item.opId === '${posted.opId}' &&
          item.delivered);`);
      await second.wait(`${pageOf(pair)}
      return items.some(item => item.opId === '${posted.opId}' &&
        item.body?.content === ${JSON.stringify(secret)});`);
    });

    await t.test('both nodes confirm the message', async () => {
      await first.wait(confirmed(pair, secret));
      await second.wait(confirmed(pair, secret));
    });
    for (const [side, nick] of [
      [first, 'ada'],
      [second, 'bob'],
    ]) {
      await side.run(`app.syncUsername('${nick}'); app.selectChat('${pair}');`);
      await side.wait(`return app.chat === '${pair}';`);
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
        await second.wait(sentFile(pair, name));
        const file = await second.run(sentFile(pair, name));
        assert.equal(file.size, size);
        assert.match(file.blob, /^[0-9a-f]{64}$/);
        const url = urlOf(file, pair);
        const part = await second.run(readRange(url, text.length - 1));
        assert.equal(part.status, 206);
        assert.equal(part.range, `bytes 0-${text.length - 1}/${size}`);
        assert.equal(part.text, text);
      },
    );

    const third = await person(t, browser, origin);
    const [higher, lower] =
      third.peer > second.peer ? [third, second] : [second, third];
    await higher.run(`
      const mesh = app.mesh;
      const signal = mesh.signaling.bind(mesh);
      mesh.signaling = (link) => {
        const channel = signal(link);
        const send = channel.send;
        channel.send = (data) => {
          if (data.description?.type === 'offer') {
            mesh.signaling = signal;
            const refuse = { protocol: 'xxii:mesh', kind: 'refuse',
              code: 'mesh/scope' };
            mesh.receive({ scope: link.scope, from: link.remote,
              userId: '${lower.identity.userId}', data: refuse }, !link.guest);
            window.keptOffer = mesh.links.get(link.remote) === link;
          }
          return send(data);
        };
        return channel;
      };`);
    const other = await connectPair(third, second);
    assert.equal(await higher.run('return window.keptOffer;'), true);
    await t.test('Retry knocks again for an unlisted device', async () => {
      for (const [side, remote] of [
        [lower, higher],
        [higher, lower],
        [higher, lower],
      ]) {
        await side.run(`
          const link = app.mesh.links.get('${remote.peer}');
          link.emit('failed', 'EUNTRUSTED');`);
        await remote.wait(`return !app.mesh.links.has('${side.peer}');`);
        const retried = await side.run(`
          return app.mesh.retry('${remote.peer}');`);
        assert.equal(retried, true);
        await side.wait(authenticated(remote));
        await remote.wait(authenticated(side));
      }
    });
    const call = async (caller, callee) => {
      await front(browser, caller.tab);
      const host = await caller.run(`
        await app.startCall('${pair}', { camera: false });
        const session = app.callSession;
        return { id: session.call, endpoint: session.endpoint,
          routed: session.api !== app.api };`);
      assert.equal(host.routed, true);
      await caller.run(JOIN);
      await caller.wait(JOINED);
      await front(browser, callee.tab);
      const answer = '#incoming-call [data-action="audio"]';
      await callee.wait(`return app.ring.call === '${host.id}' &&
        Boolean(document.querySelector(${JSON.stringify(answer)}));`);
      await callee.run(
        `document.querySelector(${JSON.stringify(answer)}).click();`,
      );
      await callee.wait(JOINED);
      assert.equal(
        await callee.run('return app.callStage.media.cameraOn;'),
        false,
      );
      const guest = await callee.run('return app.callSession.endpoint;');
      await caller.wait(hears(host.id, guest));
      await callee.wait(hears(host.id, host.endpoint));
      if (caller === second) {
        const content = 'to another contact on the same node';
        await caller.run(`await app.api.chat.send({
          chat: 'direct:${other}', type: 'message',
          body: { content: '${content}', nick: 'bob', timestamp: Date.now() },
        });`);
        await third.wait(confirmed(other, content));
        await caller.wait(hears(host.id, guest));
      }
      await callee.run('await app.closeCall();');
      await caller.wait('return !app.callSession;');
      for (const side of [caller, callee]) {
        await side.wait(`${pageOf(pair)}
          const stored = items.filter(item => item.status === 'confirmed');
          return stored.some(item => item.type === 'call' &&
            item.opId === '${host.id}') && stored.some(item =>
            item.type === 'end' && item.target === '${host.id}');`);
      }
    };
    await t.test('audio from A to B', () => call(first, second));
    await t.test('audio from B to A', () => call(second, first));
    const delayStart = (side) =>
      side.run(`
      const start = app.openCall.bind(app);
      const wait = Promise.withResolvers();
      window.started = '';
      window.resume = wait.resolve;
      app.openCall = async (...args) => {
        app.openCall = start;
        const opened = await start(...args);
        window.started = opened.id;
        await wait.promise;
        return opened;
      };`);
    const open = `
      window.opening = app.startCall('${pair}', { camera: false });`;
    const resume = 'window.resume(); await window.opening; return true;';
    await t.test('decline before the caller opens the preview', async () => {
      await delayStart(first);
      await first.run(`
        app.api.direct.on('call', ({ name, data }) => {
          if (name === 'ended') window.ended = data.call;
        });
        ${open}`);
      await first.wait('return window.started;');
      const id = await first.run('return window.started;');
      await second.wait(`return app.ring.call === '${id}';`);
      await second.run('await app.declineRing();');
      await first.wait(`return window.ended === '${id}';`);
      await first.run(resume);
      assert.equal(await first.run('return !!app.callSession;'), false);
      for (const side of [first, second]) {
        await side.wait(`${pageOf(pair)}
          return items.some(item => item.type === 'end' &&
            item.status === 'confirmed' &&
            item.target === '${id}' && item.body.peak === 1);`);
      }
    });
    await t.test('simultaneous calls keep the smaller id', async () => {
      const sides = [first, second];
      for (const side of sides) await delayStart(side);
      await Promise.all(sides.map((side) => side.run(open)));
      for (const side of sides) await side.wait('return window.started;');
      const ids = await Promise.all(
        sides.map((side) => side.run('return window.started;')),
      );
      assert.notEqual(ids[0], ids[1]);
      const [winner, loser] = ids.toSorted();
      const keep = sides[ids.indexOf(winner)];
      const drop = sides[ids.indexOf(loser)];
      await drop.wait(`return app.ring.call === '${winner}';`);
      await keep.wait(`return app.ring.call === '${loser}';`);
      await drop.run(resume);
      await keep.wait(
        `return !app.liveCalls.has('${loser}') && !app.ring.call;`,
      );
      await keep.run(resume);
      for (const side of sides) {
        await side.wait(`return app.callSession?.call === '${winner}' &&
          app.callSession.phase === 'joined' &&
          app.callSession.linkCount === 1;`);
      }
      const point = 'return app.callSession.endpoint;';
      await keep.wait(hears(winner, await drop.run(point)));
      await drop.wait(hears(winner, await keep.run(point)));
      for (const side of sides) {
        await side.wait(`${pageOf(pair)}
          return items.some(item => item.type === 'end' &&
            item.status === 'confirmed' &&
            item.target === '${loser}' && item.body.peak === 0);`);
      }
      await first.run('await app.closeCall();');
      await second.wait('return !app.callSession;');
    });

    await t.test('blocking a caller closes the link and call', async () => {
      await third.run(`
        app.syncUsername('carol');
        await app.startCall('${other}', { camera: false });`);
      await third.run(JOIN);
      await third.wait(JOINED);
      await second.wait('return !!app.ring.call;');
      await second.run(`await app.answerRing('audio');`);
      await second.wait(JOINED);
      await second.run(`app.toggleBlock('${third.identity.userId}');`);
      await second.wait(`return !app.callSession &&
        !app.mesh.links.has('${third.peer}');`);
      await third.wait('return !app.callSession;');
    });
    await t.test('a lost answering connection stops both sides', async () => {
      await second.run(`await app.startCall('${pair}', { camera: false });`);
      await second.run(JOIN);
      await second.wait(JOINED);
      await first.wait('return !!app.ring.call;');
      await first.run(`await app.answerRing('audio');`);
      await first.wait(JOINED);
      disconnect();
      await first.wait('return !app.callSession;');
      await second.wait('return !app.callSession;');
    });
    assert.equal(
      (await first.run('return app.api.uplink.state();')).endpoint,
      origin,
    );
    assert.equal(
      (await second.run('return app.api.uplink.state();')).endpoint,
      endpoint,
    );
  },
);
