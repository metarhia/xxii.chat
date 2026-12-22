'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { createHash, X509Certificate } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const harness = require('./harness.js');
const { secureNode } = require('./fixtures/two-nodes.js');

const SIZE = 20 * 1024 * 1024;
const CONTACT = '#contact-list .contact-item';
const INPUT = '#message-input';
const CONFIRM = 'xxii-confirm .confirm-action';
const quote = JSON.stringify;
const row = (text) => `[...document.querySelectorAll('#message-list .message')]
  .find(el => el.querySelector('.content')?.textContent === ${quote(text)})`;

const device = async (t, url, name) => {
  const cert = await fs.readFile('application/cert/default/cert.pem');
  const { publicKey } = new X509Certificate(cert);
  const der = publicKey.export({ type: 'spki', format: 'der' });
  const pin = createHash('sha256').update(der).digest('base64');
  const browser = await harness.launch(t, [
    ...harness.CALL_FLAGS,
    '--window-size=1280,900',
    '--disable-background-networking',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    `--ignore-certificate-errors-spki-list=${pin}`,
  ]);
  const { sessionId: tab } = await harness.openTab(browser);
  const folder = harness.temporary(t, 'xxii-files-');
  await browser.request('Browser.setDownloadBehavior', {
    behavior: 'allowAndName',
    downloadPath: folder,
    eventsEnabled: true,
  });
  const run = (body) =>
    browser.evaluate(
      tab,
      `(async () => {
    const { app } = await import('/domain.js');
    const find = selector => document.querySelector(selector);
    ${body}
  })()`,
    );
  const wait = async (condition, ms = 15000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const result = await run(`return !!(${condition});`);
      if (result) return;
      await delay(100);
    }
    const text = await run('return document.body.innerText;');
    assert.fail(
      [
        name,
        condition,
        text,
        ...browser.errors,
        ...browser.workerLogs.slice(-5),
      ].join('\n'),
    );
  };
  const click = async (selector, text) => {
    const button = text
      ? `[...document.querySelectorAll(${quote(selector)})]
          .find(item => item.textContent.trim() === ${quote(text)})`
      : `find(${quote(selector)})`;
    await wait(`(${button})?.disabled === false`);
    await run(`${button}.click();`);
  };
  const fill = (selector, value) =>
    run(`
    const field = find(${quote(selector)});
    field.focus();
    field.value = ${quote(value)};
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.blur();`);
  const open = async (link = url) => {
    await browser.request('Page.navigate', { url: link }, tab);
    await harness.waitHref(browser, tab, url);
    await harness.untilLoaded(browser, tab);
  };
  const join = async () => {
    await open();
    await click('#access-notice:not(.hidden) button');
    await click('#access-request:not([hidden]) button');
    await wait(
      `find('#access-state')?.textContent.includes('serves your account')`,
    );
    await click('[data-section=profile]');
    await fill('#username-input', name);
    await click('#settings-close');
  };
  const send = async (text) => {
    await wait(`find('#message-input')?.disabled === false`);
    await fill(INPUT, text);
    await click('#send-btn');
    await wait(row(text));
  };
  const tool = async (text, action) => {
    const button = `${row(text)}?.querySelector('[data-action="${action}"]')`;
    await wait(`${button}?.disabled === false`);
    await run(`${button}.click();`);
  };
  const download = async (file, size, byte) => {
    await click(`.file[title="${file}"] .attachment-menu`);
    const done = Promise.withResolvers();
    let name = '';
    browser.on('Browser.downloadWillBegin', ({ suggestedFilename }) => {
      name = suggestedFilename;
    });
    browser.on('Browser.downloadProgress', (event) => {
      if (event.state !== 'inProgress') done.resolve(event);
    });
    const button = '#menu [data-action=download]';
    const expression = `document.querySelector('${button}').click()`;
    await browser.request(
      'Runtime.evaluate',
      { expression, userGesture: true },
      tab,
    );
    const timer = setTimeout(() => done.resolve({ state: 'timeout' }), 90000);
    const result = await done.promise;
    const { state, guid } = result;
    clearTimeout(timer);
    assert.equal(state, 'completed', file);
    assert.equal(name, file);
    const data = await fs.readFile(path.join(folder, guid));
    assert.ok(data.equals(Buffer.alloc(size, byte)), file);
  };
  const isWorker = (item) =>
    item.type === 'service_worker' && item.url === `${url}/worker.js`;
  const pauseWorker = async () => {
    const { targetInfos } = await browser.request('Target.getTargets');
    const worker = targetInfos.find(isWorker);
    const { sessionId } = await browser.request('Target.attachToTarget', {
      targetId: worker.targetId,
      flatten: true,
    });
    await browser.request('Debugger.enable', {}, sessionId);
    await browser.request('Debugger.pause', {}, sessionId);
    return () => browser.request('Target.detachFromTarget', { sessionId });
  };
  const off = async () => {
    await wait(`[...document.querySelectorAll('.image img')]
      .every(image => image.complete)`);
    await browser.request('Page.navigate', { url: 'about:blank' }, tab);
    await harness.waitHref(browser, tab, 'about:blank');
    await browser.request('ServiceWorker.enable', {}, tab);
    const end = Date.now() + 10000;
    while (Date.now() < end) {
      await browser.request('ServiceWorker.stopAllWorkers', {}, tab);
      const { targetInfos } = await browser.request('Target.getTargets');
      if (!targetInfos.some(isWorker)) return;
      await delay(100);
    }
    assert.fail(`${name} still has a running worker`);
  };
  return {
    pauseWorker,
    off,
    download,
    run,
    wait,
    click,
    fill,
    open,
    join,
    send,
    tool,
    url,
  };
};

const invite = async (alice, bob) => {
  await bob.click('#contact-invite');
  await bob.click('dialog button', 'Create invitation');
  await bob.wait(`find('[aria-label="Your invitation"]')?.value`);
  const link = await bob.run(
    `return find('[aria-label="Your invitation"]').value;`,
  );
  assert.ok(link.startsWith(`${bob.url}/#contact=`));
  await bob.click('dialog[open] [aria-label=Close]');
  await alice.click('#contact-invite');
  await alice.fill('[aria-label="Invitation link"]', link);
  await alice.click('dialog button', 'Open link');
  await alice.click('dialog button', 'Send request');
  await bob.click(`${CONTACT} .name`);
  await bob.click('#contact-request [data-action=accept]');
  for (const person of [alice, bob]) {
    await person.wait(`find('#contact-request.hidden')`);
    await person.wait(`(await app.api.direct.list()).some(item =>
      item.conversation === app.chat && item.state === 'open' &&
      item.sent && !item.pending)`);
    assert.equal(await person.run('return location.origin;'), person.url);
  }
};

const messages = async (alice, bob) => {
  await bob.click('#brand-home');
  await bob.wait(`find('[data-view=dashboard]')`);
  await alice.send('Hello Bob');
  await alice.send('Good morning');
  await bob.wait(`find('${CONTACT} .badge')?.textContent === '2'`);
  await bob.click(`${CONTACT} .name`);
  await bob.wait(row('Good morning'));
  await bob.wait(`find('${CONTACT} .badge.hidden')`);
  await alice.wait(`${row('Good morning')}?.querySelector('.note')
    .textContent.includes('read')`);
  await alice.tool('Hello Bob', 'edit');
  await alice.fill('.message-editor textarea', 'Hello again');
  await alice.run(`find('.message-editor').requestSubmit();`);
  await bob.tool('Hello again', 'menu');
  await bob.click('#menu [data-reaction=like]');
  await alice.wait(`${row('Hello again')}?.querySelector('.reaction')`);
  await bob.tool('Hello again', 'menu');
  await bob.click('#menu [data-action=reply-quote]');
  await bob.send('Hello Alice');
  await alice.wait(`${row('Hello Alice')}?.querySelector('.quote-text')
    .textContent.includes('Hello again')`);
  await alice.fill(INPUT, 'Fruit?\n\n- [ ] Pear\n- [ ] Plum');
  await alice.click('#send-btn');
  await bob.click('.vote-choice');
  await alice.wait(
    `find('.vote-tally')?.textContent.replace(/[\\u2068\\u2069]/g, '') ===
      '1 vote'`,
  );
  const remove = async () => {
    await alice.tool('Good morning', 'delete');
    await alice.click(CONFIRM);
    await alice.wait(`!${row('Good morning')}`);
  };
  await remove();
  await alice.click('#undo-toast:not(.hidden) #undo-btn');
  await alice.wait(row('Good morning'));
  await remove();
  await alice.wait(`find('#undo-toast:not(.hidden)')`);
  await alice.wait(`find('#undo-toast.hidden')`);
  assert.ok(await bob.run(`return !!${row('Good morning')};`));
  await bob.wait(`!${row('Good morning')}`);
};

const attach = async (sender, name, size, byte) => {
  await sender.run(`
    const files = new DataTransfer();
    if (${size} === ${SIZE}) {
      const canvas = document.createElement('canvas');
      canvas.width = 32;
      canvas.height = 24;
      canvas.getContext('2d').fillRect(0, 0, 32, 24);
      const png = await new Promise(resolve => canvas.toBlob(resolve));
      files.items.add(new File([png], '${name}.png', { type: 'image/png' }));
    }
    const data = new Uint8Array(${size}).fill(${byte});
    files.items.add(new File([data], '${name}.bin'));
    const input = find('#file-input');
    input.files = files.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));`);
  await sender.wait(`find('#pending-files:not(.hidden)')`);
  await sender.send(name);
};

const transfer = async (sender, receiver, name, byte) => {
  await attach(sender, name, SIZE, byte);
  await receiver.wait(
    `find('img[alt="${name}.png"]')?.naturalWidth === 32`,
    60000,
  );
  await receiver.download(`${name}.bin`, SIZE, byte);
};

const queued = Array.from({ length: 10 }, (_, i) => `Away ${i + 1}`);
const confirmed = '#message-list .message[data-status=confirmed]';
const sequence = `[...document.querySelectorAll('${confirmed} .content')]
  .map(item => item.textContent).filter(text => text.startsWith('Away '))`;

const outage = async (b, alice, bob) => {
  await b.stop();
  for (const text of queued) await alice.send(text);
  await attach(alice, 'letter', 65536, 23);
  for (const text of ['Away 10', 'letter']) {
    await alice.wait(`${row(text)}?.querySelector('.note')
      .textContent.includes('On your server')`);
  }
  await b.start();
  await bob.wait(`${sequence}.length === 10`, 90000);
  assert.deepEqual(await bob.run(`return ${sequence};`), queued);
  await bob.wait(`${row('letter')}?.dataset.status === 'confirmed'`, 60000);
  await bob.download('letter.bin', 65536, 23);
  await alice.wait(
    `${row('letter')}?.querySelector('.note')
    .textContent === 'read'`,
    60000,
  );
};

const alone = async (a, alice, bob) => {
  await bob.off();
  await alice.send('For later');
  await alice.wait(`${row('For later')}?.querySelector('.note')
    .textContent === 'sent'`);
  await alice.off();
  await a.stop();
  await bob.open();
  await bob.click(`${CONTACT} .name`);
  await bob.wait(row('For later'));
  await a.start();
  await alice.open();
  await alice.click(`${CONTACT} .name`);
  await alice.wait(row('For later'));
};

const profile = async (person) => {
  await person.click('#settings-btn');
  await person.click('[data-section=profile]');
};

const pair = async (alice, second) => {
  await profile(alice);
  await alice.click('[data-act=pair][data-mode=link]');
  await alice.wait(`find('xxii-pairing [data-p=link]')?.value`);
  const link = await alice.run(
    `return find('xxii-pairing [data-p=link]').value;`,
  );
  await second.join();
  await second.off();
  await second.open(link);
  await second.click('xxii-pairing [data-act=join]');
  for (const [side, other] of [
    [second, alice],
    [alice, second],
  ]) {
    await side.wait(`find('xxii-pairing [data-p=sas]')`, 45000);
    await other.wait(`find('xxii-pairing .pairing-code')`);
    const code = await other.run(
      `return find('xxii-pairing .pairing-code').textContent;`,
    );
    const digits = code.replaceAll(' ', '');
    assert.match(digits, /^\d{8}$/);
    await side.fill('xxii-pairing [data-p=sas]', digits);
    await side.click('xxii-pairing [data-act=approve]');
  }
  await alice.wait(`find('xxii-settings-devices .row[data-device]')`, 60000);
  await second.wait(`find('${CONTACT}')`, 60000);
  await alice.click('#settings-close');
  await second.click('#settings-close');
};

const history = async (a, b, alice, bob, second) => {
  await pair(alice, second);
  await second.click(`${CONTACT} .name`);
  await second.wait(row('For later'), 45000);
  await Promise.all([alice.off(), bob.off(), second.off()]);
  await Promise.all([a.stop(), b.stop()]);
  await second.open();
  await second.click(`${CONTACT} .name`);
  await second.wait(row('Hello again'));
  await second.wait(row('For later'));
  assert.deepEqual(await second.run(`return ${sequence};`), queued);
  for (const text of ['Hello Alice', 'flowers', 'berries', 'letter']) {
    await second.wait(row(text));
  }
  await second.wait(
    `find('.vote-tally')?.textContent.replace(/[\\u2068\\u2069]/g, '') ===
      '1 vote'`,
  );
  await second.wait(`find('.reaction')`);
  assert.equal(await second.run(`return !!${row('Good morning')};`), false);
  await second.off();
  await Promise.all([a.start(), b.start()]);
  for (const side of [alice, bob]) {
    await side.open();
    await side.click(`${CONTACT} .name`);
    await side.wait(row('For later'));
  }
};

const leave = '.call-controls [data-action=leave]';
const ring = async (caller, other) => {
  await caller.click('#call-btn');
  await caller.click('#prejoin [data-action=join]');
  await other.wait(`find('#incoming-call')`, 30000);
};
const call = async (caller, other) => {
  await ring(caller, other);
  await other.click('#incoming-call [data-action=video]');
  for (const side of [caller, other]) {
    await side.wait(
      `find('.call-tile:not(.local) video')?.videoWidth > 0`,
      30000,
    );
  }
  await caller.click(leave);
  for (const side of [caller, other]) await side.wait(`!find('${leave}')`);
};

const policy = async (alice, bob) => {
  const chat = await alice.run('return app.chat;');
  const pair = `(await app.api.personal.query({ entity: 'direct-pairs' }))
    .items.find(({ value }) => value.key === ${quote(chat)})?.value`;
  const action = async (side, name) => {
    await side.click(`${CONTACT} .row-more`);
    await side.click(`#nav-menu [data-action="${name}"]`);
  };
  await action(alice, 'contact-block');
  await alice.wait(`find('#contact-request [data-action=unblock]')`);
  await alice.wait(`${pair}?.policy`);
  await bob.send('While blocked');
  await bob.wait(`${row('While blocked')}?.querySelector('.note')
    .textContent.includes('On your server')`);
  await alice.click('#contact-request [data-action=unblock]');
  await alice.wait(row('While blocked'), 60000);
  const remove = async (side) => {
    await action(side, 'leave');
    await side.click(CONFIRM);
    await side.wait(`!find('${CONTACT}')`);
    await side.wait(`!${pair}`);
  };
  await remove(alice);
  await invite(bob, alice);
  await remove(alice);
  await invite(alice, bob);
  await bob.send('Back again');
  await alice.wait(row('Back again'));
  await alice.wait(row('Hello again'));
};

const removeDevice = async (alice, bob, second) => {
  await second.open();
  await second.click(`${CONTACT} .name`);
  await second.wait(row('Back again'), 30000);
  await profile(alice);
  await ring(second, bob);
  const resume = await second.pauseWorker();
  await alice.click('xxii-settings-devices [data-act=remove]');
  await alice.click(CONFIRM);
  await alice.wait(`!find('xxii-settings-devices .row[data-device]')`);
  await bob.wait(`!find('#incoming-call')`);
  await resume();
  await profile(second);
  await second.wait(`find('[data-part=revoked]')`, 45000);
};

test('a direct chat on two nodes', { timeout: 420000 }, async (t) => {
  const a = await secureNode(t, harness);
  const b = await secureNode(t, harness);
  const alice = await device(t, a.url, 'Alice');
  const bob = await device(t, b.url, 'Bob');
  await Promise.all([alice.join(), bob.join()]);
  await invite(alice, bob);
  await messages(alice, bob);
  await transfer(alice, bob, 'flowers', 21);
  await transfer(bob, alice, 'berries', 22);
  await outage(b, alice, bob);
  await alone(a, alice, bob);
  const second = await device(t, a.url, 'Second');
  await history(a, b, alice, bob, second);
  await call(alice, bob);
  await call(bob, alice);
  await ring(alice, bob);
  await bob.click('#incoming-call [data-action=decline]');
  await bob.wait(`find('#message-list').innerText.includes('missed call')`);
  await policy(alice, bob);
  await removeDevice(alice, bob, second);
  await alice.click('#settings-close');
  await bob.off();
  b.redirect(a);
  await alice.send('Waiting for the right key');
  const bar = `find('#contact-request')`;
  const warning = `${bar}?.innerText.includes('server key changed')`;
  await alice.wait(warning, 45000);
  b.redirect(b);
  await alice.wait(`!${warning}`, 60000);
  await bob.open();
  await bob.click(`${CONTACT} .name`);
  await bob.wait(row('Waiting for the right key'), 60000);
});
