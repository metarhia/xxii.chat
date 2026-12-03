'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const harness = require('./harness.js');
const kit = require('./fixtures/multi-device/pairing-kit.js');

const { ORIGIN, launch, startCallServer } = harness;
const { PEERS, READY, DIALOG, installation, click, typeInto } = kit;
const { approve, codeOf, isUser, isUpstream, userOf } = kit;

test('a pairing QR keeps black modules on a white background', async (t) => {
  await startCallServer(t);
  const browser = await launch(t, []);
  const device = await installation(t, browser, PEERS[0]);
  const admin = await device.open(`${ORIGIN}/`);
  await admin.wait(READY, 60000);
  await admin.run(`app.openPairing('link'); return true;`);
  await admin.run(click('[data-act="invite-qr"]'));
  const qr = `${DIALOG}.querySelector('.pairing-qr')`;
  await admin.wait(`return Boolean(${qr});`);
  const verify = async () => {
    const colors = await admin.run(`
      const svg = ${qr};
      return ['rect', 'path'].map((tag) => {
        const { fill, stroke } = getComputedStyle(svg.querySelector(tag));
        return { fill, stroke };
      });`);
    assert.deepEqual(colors, [
      { fill: 'rgb(255, 255, 255)', stroke: 'none' },
      { fill: 'rgb(0, 0, 0)', stroke: 'none' },
    ]);
  };
  await verify();
  await browser.request(
    'Emulation.setEmulatedMedia',
    { features: [{ name: 'forced-colors', value: 'active' }] },
    admin.tab,
  );
  await verify();
});

test(
  'two devices link by link and a third by code with a typed code',
  { timeout: 580000 },
  async (t) => {
    await startCallServer(t);
    const browser = await launch(t, []);
    const a = await installation(t, browser, PEERS[0]);
    const b = await installation(t, browser, PEERS[1]);
    const c = await installation(t, browser, PEERS[2]);
    const admin = await a.open(`${ORIGIN}/`);
    await admin.wait(READY, 60000);
    const before = await userOf(admin);

    await t.test(
      'a link opens the join dialog and leaves no trace',
      async () => {
        await admin.run(`app.openPairing('link'); return true;`);
        await admin.run(click('[data-act="invite-link"]'));
        await admin.wait(`return ${DIALOG}.querySelector('[data-p="link"]')
        ?.value.includes('#pair=');`);
        const link = await admin.run(
          `return ${DIALOG}.querySelector('[data-p="link"]').value;`,
        );
        assert.ok(link.startsWith(`${ORIGIN}/#pair=`));
        const joiner = await b.open(link);
        await joiner.wait(READY, 60000);
        await joiner.wait(`return ${DIALOG}?.isOpen === true &&
        ${DIALOG}.querySelector('[data-p="text"]')
          .value.startsWith('#pair=');`);
        const href = await joiner.run(`return [location.href, history.length,
        document.referrer];`);
        assert.ok(!href[0].includes('pair='), href[0]);
        assert.ok(!href[0].includes('#'), href[0]);
        const shown = await joiner.run(
          `return ${DIALOG}.querySelector('[data-p="where"]').textContent;`,
        );
        assert.ok(shown.includes(ORIGIN), shown);
        await joiner.run(`
        ${DIALOG}.querySelector('input[value="replace"]').click();
        return true;`);
        await joiner.run(click('[data-act="join"]'));
        await approve(joiner, admin);
        await approve(admin, joiner);
        await joiner.wait(isUser(before.userId), 60000);
        await admin.wait(
          `return (await app.api.identity.membership()).devices.length === 2;`,
        );
        const after = await userOf(joiner);
        assert.equal(after.userId, before.userId);
        assert.equal(after.enrolled.policy, 'replace');
        assert.notEqual(after.enrolled.from, before.userId);
        await joiner.wait(isUpstream(before.userId), 60000);
        b.joiner = joiner;
      },
    );

    await t.test('a third device joins by code and verification', async () => {
      await admin.run(click('[data-act="dismiss"]'));
      await admin.run(click('[data-act="invite-code"]'));
      await admin.wait(`return /\\d{4} \\d{4}/.test(
        ${DIALOG}.querySelector('.pairing-code')?.textContent ?? '');`);
      const code = await admin.run(
        `return ${DIALOG}.querySelector('.pairing-code').textContent;`,
      );
      const third = await c.open(`${ORIGIN}/`);
      await third.wait(READY, 60000);
      await third.run(`app.openPairing('join'); return true;`);
      await third.wait(`return ${DIALOG}.isOpen;`);
      await third.run(typeInto('[data-p="code"]', code));
      await third.run(click('[data-act="join"]'));
      await approve(third, admin);
      await approve(admin, third);
      await third.wait(isUser(before.userId), 60000);
      await admin.wait(
        `return (await app.api.identity.membership()).devices.length === 3;`,
      );
      await third.wait(isUpstream(before.userId), 60000);
      const members = await admin.run(
        `return (await app.api.identity.membership()).devices
          .map((d) => d.deviceId).sort();`,
      );
      const second = await userOf(b.joiner);
      const thirdUser = await userOf(third);
      assert.deepEqual(
        members,
        [before.deviceId, second.deviceId, thirdUser.deviceId].sort(),
      );
      assert.equal(second.userId, thirdUser.userId);
    });
  },
);

test(
  'a wrong typed code aborts the pairing',
  { timeout: 280000 },
  async (t) => {
    await startCallServer(t);
    const browser = await launch(t, []);
    const a = await installation(t, browser, PEERS[0]);
    const b = await installation(t, browser, PEERS[1]);
    const admin = await a.open(`${ORIGIN}/`);
    await admin.wait(READY, 60000);
    const joiner = await b.open(`${ORIGIN}/`);
    await joiner.wait(READY, 60000);
    const own = await userOf(joiner);
    await admin.run(`app.openPairing('link'); return true;`);
    await admin.run(click('[data-act="invite-code"]'));
    await admin.wait(`return /\\d{4} \\d{4}/.test(
    ${DIALOG}.querySelector('.pairing-code')?.textContent ?? '');`);
    const code = await admin.run(
      `return ${DIALOG}.querySelector('.pairing-code').textContent;`,
    );
    await joiner.run(`app.openPairing('join'); return true;`);
    await joiner.run(typeInto('[data-p="code"]', code));
    await joiner.run(click('[data-act="join"]'));
    await joiner.wait(
      `return Boolean(${DIALOG}.querySelector('[data-p="sas"]'));`,
      60000,
    );
    const real = await codeOf(admin);
    const wrong = real === '00000000' ? '11111111' : '00000000';
    await joiner.run(typeInto('[data-p="sas"]', wrong));
    await joiner.run(click('[data-act="approve"]'));
    await joiner.wait(
      `return (await app.api.link.state()).flow.status === 'failed';`,
    );
    await admin.wait(
      `return (await app.api.link.state()).flow.status === 'cancelled';`,
    );
    const after = await userOf(joiner);
    assert.equal(after.userId, own.userId);
    assert.equal(after.enrolled, null);
    const members =
      await admin.run(`return (await app.api.identity.membership())
    .devices.length;`);
    assert.equal(members, 1);
  },
);

test('a device is linked over an existing mesh link', async (t) => {
  await startCallServer(t);
  const browser = await launch(t, []);
  const a = await installation(t, browser, PEERS[0]);
  const b = await installation(t, browser, PEERS[1]);
  const admin = await a.open(`${ORIGIN}/`);
  await admin.wait(READY, 60000);
  const joiner = await b.open(`${ORIGIN}/`);
  await joiner.wait(READY, 60000);
  const before = await userOf(admin);
  const joining = await userOf(joiner);
  const linked = (peer) => `const link = app.mesh.links.get('${peer}');
    return Boolean(link?.connected && link.principal);`;
  await admin.wait(linked(joining.deviceId), 90000);
  await joiner.wait(linked(before.deviceId), 90000);
  await admin.wait(
    `return (await app.api.link.state()).peers.length === 1;`,
    60000,
  );
  await admin.run(`app.openPairing('link'); return true;`);
  await admin.wait(
    `return Boolean(${DIALOG}.querySelector('[data-act="invite-mesh"]'));`,
  );
  await admin.run(click('[data-act="invite-mesh"]'));
  await joiner.wait(
    `return ${DIALOG}?.isOpen === true &&
    Boolean(${DIALOG}.querySelector('[data-act="accept"]'));`,
    60000,
  );
  await joiner.run(click('[data-act="accept"]'));
  await approve(joiner, admin);
  await approve(admin, joiner);
  await joiner.wait(isUser(before.userId), 60000);
  const flows = await Promise.all([
    admin.run(`return (await app.api.link.state()).flow.transport;`),
    joiner.run(`return (await app.api.link.state()).flow.transport;`),
  ]);
  assert.deepEqual(flows, ['mesh', 'mesh']);
  await admin.wait(
    `return (await app.api.identity.membership()).devices.length === 2;`,
  );
  await joiner.wait(isUpstream(before.userId), 60000);
});
