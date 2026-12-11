'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const harness = require('./harness.js');
const kit = require('./fixtures/multi-device/pairing-kit.js');

const { ORIGIN, launch, startCallServer } = harness;
const { PEERS, READY, DIALOG, installation, click, typeInto } = kit;
const { approve, submitApproval, codeOf, isUser, isUpstream, userOf } = kit;

test('Link shows all invitation formats and a high-contrast QR', async (t) => {
  await startCallServer(t);
  const browser = await launch(t, []);
  const device = await installation(t, browser, PEERS[0]);
  const admin = await device.open(`${ORIGIN}/`);
  await admin.wait(READY, 60000);
  await admin.run(`app.openPairing('link'); return true;`);
  const qr = `${DIALOG}.querySelector('.pairing-qr')`;
  await admin.wait(`return Boolean(${qr});`);
  const formats = await admin.run(`
    const { flow } = await app.api.link.state();
    const panel = ${DIALOG};
    const share = panel.querySelector('.pairing-share-details');
    const field = share.querySelector('input');
    const center = (node) => {
      const rect = node.getBoundingClientRect();
      return rect.x + rect.width / 2;
    };
    const values = share.querySelectorAll('.pairing-code, input');
    const copy = [...share.querySelectorAll('button')].map((button) => [
      button.textContent, button.getAttribute('aria-label'),
      button.querySelector('svg')?.dataset.icon,
    ]);
    const copied = [];
    navigator.clipboard.writeText = async (value) => { copied.push(value); };
    share.querySelectorAll('button').forEach((button) => button.click());
    return { qr: flow.material.qr, link: flow.material.link,
      visibleCode: panel.querySelector('.pairing-code').textContent,
      rounded: getComputedStyle(field).borderRadius,
      centered: [...values].every((node) =>
        getComputedStyle(node).textAlign === 'center' &&
        Math.abs(center(node) - center(share)) < 1),
      copy, copied,
      intermediate: Boolean(panel.querySelector('[data-act="dismiss"]') ||
        panel.querySelector('[data-act="cancel"]')) };`);
  assert.equal(formats.qr, formats.link);
  assert.match(formats.link, /\/#pair=/);
  assert.match(formats.visibleCode, /^\d{4} \d{4}$/);
  assert.equal(formats.rounded, '8px');
  assert.equal(formats.centered, true);
  assert.deepEqual(formats.copy, [
    ['', 'Copy code', 'copy'],
    ['', 'Copy link', 'copy'],
  ]);
  assert.deepEqual(formats.copied, [formats.visibleCode, formats.link]);
  assert.equal(formats.intermediate, false);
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
  await admin.run(click('[data-act="close"]'));
  await admin.wait(`return (await app.api.link.state()).flow === null;`);
  await admin.run(`app.openPairing('join'); return true;`);
  await admin.wait(`return ${DIALOG}?.isOpen;`);
  assert.equal(
    await admin.run(`return ${DIALOG}.querySelector('[name="policy"]');`),
    null,
  );
  await admin.run(`
    globalThis.BarcodeDetector = undefined;
    const { encodeQr } = await import('/qr.js');
    const { size, rows } = encodeQr(${JSON.stringify(formats.link)});
    const px = 6;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = (size + 8) * px;
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#000';
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (rows[y][x]) context.fillRect((x + 4) * px, (y + 4) * px, px, px);
      }
    }
    navigator.mediaDevices.getUserMedia = async () => {
      const stream = canvas.captureStream(5);
      const [track] = stream.getVideoTracks();
      const tick = setInterval(() => {
        if (track.readyState === 'ended') {
          clearInterval(tick);
          return;
        }
        context.fillRect(0, 0, 1, 1);
        track.requestFrame();
      }, 100);
      return stream;
    };
    const photo = await new Promise((resolve) => canvas.toBlob(resolve));
    const data = new DataTransfer();
    data.items.add(new File([photo], 'invitation.png', { type: photo.type }));
    const input = ${DIALOG}.querySelector('[data-p="photo"]');
    input.files = data.files;
    input.dispatchEvent(new Event('change'));
    return true;
  `);
  const scanned = `return ${DIALOG}.querySelector('[data-p="text"]').value ===
    ${JSON.stringify(formats.link)};`;
  await admin.wait(scanned);
  const styles = await admin.run(`
    const actions = ${DIALOG}.querySelectorAll('.pairing-input-actions button');
    return [...actions].map((button) => {
      const { backgroundColor, color, minHeight, paddingInline } =
        getComputedStyle(button);
      return { backgroundColor, color, minHeight, paddingInline };
    });`);
  assert.deepEqual(styles, [styles[0], styles[0], styles[0]]);
  await admin.run(typeInto('[data-p="text"]', ''));
  await admin.run(click('[data-act="scan"]'));
  await admin.wait(scanned);
  await admin.wait(
    `return ${DIALOG}.querySelector('video').srcObject === null;`,
  );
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
      'an invitation opens inline in Profile and leaves no trace',
      async () => {
        const source = await b.open(`${ORIGIN}/`);
        await source.wait(READY, 60000);
        await source.wait(`const state = await app.api.personal.state();
          return state.state === 'ready' && state.keys.keys > 0 &&
            app.personal.mode() === 'replica';`);
        await source.run(`
          const store = await import('/collections-store.js');
          const note = 'note-74e30a6b-1942-41bb-9861-587eb680dec8';
          return store.writeSaved(note, { text: 'Existing note' });`);
        await source.wait(`const counts = await app.api.link.mergePreview({});
          return counts.notes === 1;`);
        await admin.run(`app.openPairing('link'); return true;`);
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
        await joiner.run(click('[data-act="join"]'));
        await admin.wait(
          `return Boolean(${DIALOG}.querySelector('[data-p="sas"]'));`,
        );
        const approvals = await admin.run(`
          const { buildReview } = await import('/pairing-review.js');
          const { flow } = await app.api.link.state();
          const preview = { ...flow, role: 'join', approved: false };
          const early = buildReview({ ...preview, terms: null, rev: 0 });
          const ready = buildReview(preview);
          const canApprove = (review) =>
            Boolean(review.querySelector('[data-act="approve"]'));
          return [canApprove(early), canApprove(ready)];`);
        assert.deepEqual(approvals, [false, true]);
        await joiner.wait(
          `return Boolean(${DIALOG}.querySelector('.pairing-code'));`,
        );
        const sas = await codeOf(joiner);
        assert.match(sas, /^\d{8}$/);
        await admin.run(typeInto('[data-p="sas"]', sas));
        await admin.run(`
          app.api.link.on('state', ({ flow }) => {
            if (!flow?.peerApproved || flow.approved) return;
            const panel = ${DIALOG};
            globalThis.reviewAfterPeerApproval = {
              code: panel.querySelector('[data-p="sas"]').value,
              enabled: !panel.querySelector('[data-act="approve"]').disabled,
            };
          });`);
        await joiner.wait(`const { flow } = await app.api.link.state();
          return flow?.merge?.notes === 1 && flow.terms;`);
        await source.run(`
          const store = await import('/collections-store.js');
          const note = 'note-01c208b1-e216-4736-9516-4be57a104026';
          return store.writeSaved(note, { text: 'Added during review' });`);
        await source.wait(`const counts = await app.api.link.mergePreview({});
          return counts.notes === 2;`);
        const proof = await submitApproval(joiner, admin);
        await joiner.wait(`const { flow } = await app.api.link.state();
          const panel = ${DIALOG};
          return !flow.approved && flow.merge.notes === 2 &&
            panel.querySelector('[data-p="merge-update"]') &&
            panel.querySelector('[data-p="sas"]').value === '' &&
            panel.querySelector('[data-act="approve"]').disabled;`);
        assert.equal(
          await joiner.run(`const view = await app.api.link.approve(
            ${JSON.stringify(proof)});
            return view.flow.approved;`),
          false,
        );
        assert.equal(
          await admin.run(
            `return (await app.api.link.state()).flow.peerApproved;`,
          ),
          false,
        );
        await approve(joiner, admin);
        await admin.wait(`return Boolean(globalThis.reviewAfterPeerApproval);`);
        assert.deepEqual(
          await admin.run(`return globalThis.reviewAfterPeerApproval;`),
          {
            code: sas,
            enabled: true,
          },
        );
        await admin.run(click('[data-act="approve"]'));
        await joiner.wait(isUser(before.userId), 60000);
        await admin.wait(
          `return (await app.api.identity.membership()).devices.length === 2;`,
        );
        const after = await userOf(joiner);
        assert.equal(after.userId, before.userId);
        assert.equal(after.enrolled.policy, 'merge');
        assert.notEqual(after.enrolled.from, before.userId);
        await joiner.wait(isUpstream(before.userId), 60000);
        b.joiner = joiner;
      },
    );

    await t.test('a third device joins by code and verification', async () => {
      await admin.run(click('[data-act="close"]'));
      await admin.run(`app.openPairing('link'); return true;`);
      await admin.wait(`return /\\d{4} \\d{4}/.test(
        ${DIALOG}.querySelector('.pairing-code')?.textContent ?? '');`);
      const code = await admin.run(
        `return ${DIALOG}.querySelector('.pairing-code').textContent;`,
      );
      const third = await c.open(`${ORIGIN}/`);
      await third.wait(READY, 60000);
      await third.run(`app.openPairing('join'); return true;`);
      await third.wait(`return ${DIALOG}.isOpen;`);
      await third.run(typeInto('[data-p="text"]', code));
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
    await admin.wait(`return /\\d{4} \\d{4}/.test(
    ${DIALOG}.querySelector('.pairing-code')?.textContent ?? '');`);
    const code = await admin.run(
      `return ${DIALOG}.querySelector('.pairing-code').textContent;`,
    );
    await joiner.run(`app.openPairing('join'); return true;`);
    await joiner.run(typeInto('[data-p="text"]', code));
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
    `return Boolean(${DIALOG}.querySelector('[data-p="link"]')) &&
      !${DIALOG}.querySelector('[data-p="nearby"]').hidden;`,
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
