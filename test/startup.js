'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { existsSync } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { ChildProcess, spawnSync } = require('node:child_process');

const harness = require('./harness.js');

const { ORIGIN, launch, stopServer, untilLoaded } = harness;
const { RELEASE_CACHE, RELEASE_URL } = harness;

test('a hanging file frees its child’s port for the next file', async (t) => {
  const dir = harness.temporary(t, 'xxii-run-');
  const port = path.join(dir, 'port');
  const hung = path.join(dir, 'hung.js');
  const next = path.join(dir, 'next.js');
  const listen = `const net = require('node:net');
    const fs = require('node:fs');
    const file = ${JSON.stringify(port)};
    const server = net.createServer();`;
  const child = `${listen}
    setTimeout(() => process.exit(1), 10000);
    server.listen(0, '127.0.0.1', () =>
      fs.writeFileSync(file, String(server.address().port)));`;
  await fs.writeFile(
    hung,
    `require('node:test')('passes', () => {
    require('node:child_process').spawn(process.execPath,
      ['-e', ${JSON.stringify(child)}], { stdio: 'ignore' });
  });`,
  );
  await fs.writeFile(
    next,
    `${listen}
    server.listen(Number(fs.readFileSync(file)), '127.0.0.1', () => {
      server.close();
      console.log('port released');
    });`,
  );
  const run = `require('./test/run.js').runList(process.argv.slice(1), 1, 2000)
    .then(code => process.exitCode = code);`;
  const args = ['-e', run, hung, next];
  const options = { timeout: 15000, encoding: 'utf8' };
  const result = spawnSync(process.execPath, args, options);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /hung\.js.*timed out/);
  assert.match(result.stdout, /port released/);
});

test('the node stops even if closing the browser fails', async (t) => {
  const scope = { after: (fn) => t.after(() => assert.rejects(fn(), /close/)) };
  const server = await harness.startCallServer(scope);
  const browser = await launch(scope);
  const order = [];
  server.once('exit', () => {
    order.push(existsSync(server.xxiiData) ? 'server' : 'missing data');
  });
  const close = browser.close.bind(browser);
  browser.close = () => {
    close();
    order.push('browser');
    throw new Error('failed to close');
  };
  t.after(async () => {
    assert.deepEqual(order, ['browser', 'server']);
    await assert.rejects(fs.stat(server.xxiiData), { code: 'ENOENT' });
  });
});

test('a failed DevTools handshake leaves no Chrome or pipe', async (t) => {
  const spawn = t.mock.method(ChildProcess.prototype, 'spawn');
  t.mock.method(WebSocket.prototype, 'send', () => {
    throw new Error('handshake failed');
  });
  await assert.rejects(launch(t), /handshake/);
  const chrome = spawn.mock.calls[0].this;
  t.after(() => {
    assert.ok(chrome.signalCode || chrome.exitCode !== null);
    assert.equal(chrome.stderr.destroyed, true);
  });
});

const NAMES = [
  'xxii-app',
  'xxii-chat-sidebar',
  'xxii-chat-header',
  'xxii-chat-scroll',
  'xxii-chat-timeline',
  'xxii-chat-composer',
  'xxii-settings',
  'xxii-recordings-screen',
  'xxii-chat-panel',
  'xxii-menu',
  'xxii-lightbox',
  'xxii-toast',
];

const openPage = async (browser, context, path = '/') => {
  const url = `${ORIGIN}${path}`;
  const { sessionId } = await harness.openTab(browser, context);
  const navigation = await browser.request('Page.navigate', { url }, sessionId);
  assert.equal(navigation.errorText, undefined);
  await harness.waitHref(browser, sessionId, url);
  await untilLoaded(browser, sessionId);
  return sessionId;
};

const accepted = async (browser, session) => {
  await harness.acceptPerson(browser, session);
  await harness.wait(browser, session, harness.READY);
};

const attachWorker = async (browser) => {
  const { targetInfos } = await browser.request('Target.getTargets');
  const worker = targetInfos.find(
    (info) =>
      info.type === 'service_worker' && info.url === `${ORIGIN}/worker.js`,
  );
  assert.ok(worker);
  const attach = { targetId: worker.targetId, flatten: true };
  const { sessionId } = await browser.request('Target.attachToTarget', attach);
  return sessionId;
};

const startupPage = async (t, browser, source) => {
  const browserContextId = await harness.newContext(t, browser);
  const { targetId } = await browser.request('Target.createTarget', {
    url: 'about:blank',
    browserContextId,
  });
  const { sessionId } = await browser.request('Target.attachToTarget', {
    targetId,
    flatten: true,
  });
  const send = (method, params) => browser.request(method, params, sessionId);
  await send('Runtime.enable', {});
  await send('Page.enable', {});
  await send('Page.addScriptToEvaluateOnNewDocument', { source });
  return {
    sessionId,
    send,
    navigate: async (path = '/') => {
      const url = ORIGIN + path;
      await send('Page.navigate', { url });
      await harness.waitHref(browser, sessionId, url);
    },
    evaluate: (expression) => browser.evaluate(sessionId, expression),
  };
};

const startupClock = `
  const clock = new AbortController();
  const timeout = AbortSignal.timeout;
  AbortSignal.timeout = (ms) => ms === 35000 ? clock.signal : timeout(ms);
  window.expireStartup = () => clock.abort();
`;

const replaceAsset = async (t, browser, file, reply) => {
  browser.on('Fetch.requestPaused', ({ requestId }, session) => {
    if (session !== undefined) return;
    const fulfill = { requestId, ...reply };
    browser.request('Fetch.fulfillRequest', fulfill).catch(() => {});
  });
  const patterns = [{ urlPattern: `*${file}` }];
  await browser.request('Fetch.enable', { patterns });
  harness.defer(t, () => browser.request('Fetch.disable').catch(() => {}));
};

const failureOf = async (browser, page) => {
  await page.navigate();
  const error = await untilLoaded(browser, page.sessionId).catch((e) => e);
  assert.ok(error instanceof Error);
  return error.message;
};

const startupFailure = `(() => {
  const status = document.querySelector('[role="status"]');
  return status.textContent.includes('Could not start XXII Chat') &&
    !document.querySelector('main button').hidden &&
    document.querySelector('[role="progressbar"]').hidden;
})()`;

test(
  'startup offers recovery when the browser cannot finish',
  {
    timeout: 60000,
  },
  async (t) => {
    await harness.startCallServer(t);
    const browser = await launch(t);

    await t.test(
      'registration has a deadline and can be retried',
      async (t) => {
        const page = await startupPage(
          t,
          browser,
          `
      if (!sessionStorage.getItem('test:startup-retry')) {
        ${startupClock}
        window.registrationStarted = Promise.withResolvers();
        window.pendingRegistration = Promise.withResolvers();
        navigator.serviceWorker.getRegistration = async () => undefined;
        navigator.serviceWorker.register = () => {
          registrationStarted.resolve();
          return pendingRegistration.promise;
        };
      }
    `,
        );
        await page.navigate();
        await page.evaluate('registrationStarted.promise');
        const style = await page.evaluate(`(() => {
      const progress = document.querySelector('[role="progressbar"]');
      return [getComputedStyle(progress).height,
        getComputedStyle(progress, '::before').backgroundColor,
        getComputedStyle(document.documentElement).backgroundColor];
    })()`);
        assert.deepEqual(style, ['3px', 'rgb(255, 255, 255)', 'rgb(0, 0, 0)']);
        assert.equal(
          await page.evaluate(`(async () => {
      expireStartup();
      pendingRegistration.resolve({ active: { state: 'activated' } });
      await new Promise(requestAnimationFrame);
      return ${startupFailure} && !sessionStorage.getItem('xxii:starting');
    })()`),
          true,
        );
        await page.evaluate(`
          sessionStorage.setItem('test:startup-retry', 'yes');
          document.querySelector('main button').click();
        `);
        await untilLoaded(browser, page.sessionId);
        await accepted(browser, page.sessionId);
      },
    );

    await t.test(
      'a stalled startup script can show the recovery screen',
      async (t) => {
        const page = await startupPage(t, browser, startupClock);
        const paused = Promise.withResolvers();
        browser.on('Fetch.requestPaused', ({ requestId }, session) => {
          if (session === page.sessionId) paused.resolve(requestId);
        });
        await page.send('Fetch.enable', {
          patterns: [{ urlPattern: '*/bootstrap.js' }],
        });
        await page.navigate('/watch.html');
        const requestId = await paused.promise;
        await page.evaluate(`(async () => {
          await new Promise(requestAnimationFrame);
          expireStartup();
        })()`);
        assert.equal(await page.evaluate(startupFailure), true);
        await page.send('Fetch.continueRequest', { requestId });
      },
    );

    await t.test(
      'a redundant worker reports a failed installation',
      async (t) => {
        const page = await startupPage(
          t,
          browser,
          `
      const worker = new EventTarget();
      worker.state = 'installing';
      const registration = new EventTarget();
      registration.installing = worker;
      window.registrationStarted = Promise.withResolvers();
      const listen = worker.addEventListener.bind(worker);
      worker.addEventListener = (name, ...args) => {
        listen(name, ...args);
        if (name === 'statechange') registrationStarted.resolve();
      };
      navigator.serviceWorker.getRegistration = async () => registration;
      window.failInstallation = () => {
        registration.installing = null;
        worker.state = 'redundant';
        worker.dispatchEvent(new Event('statechange'));
      };
    `,
        );
        await page.navigate();
        await page.evaluate('registrationStarted.promise');
        assert.equal(
          await page.evaluate(`(async () => {
      failInstallation();
      await new Promise(requestAnimationFrame);
      return ${startupFailure};
    })()`),
          true,
        );
      },
    );

    await t.test(
      'an already-active worker gets one reload attempt',
      async (t) => {
        const page = await startupPage(
          t,
          browser,
          `
      const loads = Number(sessionStorage.getItem('test:startup-loads')) + 1;
      sessionStorage.setItem('test:startup-loads', loads);
      const registration = new EventTarget();
      registration.active = { state: 'activated' };
      navigator.serviceWorker.getRegistration = async () => registration;
    `,
        );
        const loaded = Promise.withResolvers();
        browser.on('Page.loadEventFired', (_, session) => {
          if (session !== page.sessionId) return;
          page
            .evaluate(
              `${startupFailure} &&
        sessionStorage.getItem('test:startup-loads') === '2'`,
            )
            .then((ready) => {
              if (ready) loaded.resolve();
            })
            .catch(() => {});
        });
        await page.navigate('/watch.html#startup');
        await loaded.promise;
        assert.equal(await page.evaluate('location.hash'), '#startup');
      },
    );

    await t.test('a failed start names its error and stack', async (t) => {
      const page = await startupPage(
        t,
        browser,
        `navigator.serviceWorker.getRegistration = async () => {
          const error = new Error('no registration lookup');
          throw Object.assign(error, { code: 'E_LOOKUP' });
        };`,
      );
      const failure = await failureOf(browser, page);
      const lookup = 'no registration lookup';
      const head = `XXII Chat could not start: Error [E_LOOKUP]: ${lookup}`;
      assert.ok(failure.includes(`Console: ${head}\nError: ${lookup}\n`));
      assert.match(failure, /\n\s+at start \(\S+\/bootstrap\.js:\d+/);
    });

    await t.test(
      'a worker module that throws at import is named',
      async (t) => {
        const file = path.join(__dirname, '../application/static/hash.js');
        const source = await fs.readFile(file, 'utf8');
        const body = `throw new Error('broken hash module');\n${source}`;
        await replaceAsset(t, browser, '/hash.js', {
          responseCode: 200,
          responseHeaders: [{ name: 'Content-Type', value: 'text/javascript' }],
          body: Buffer.from(body).toString('base64'),
        });
        const page = await startupPage(t, browser, '');
        const failure = await failureOf(browser, page);
        assert.match(failure, /Console: XXII Chat could not start: TypeError/);
        assert.match(failure, /Error: broken hash module\n\s+at \S+\/hash\.js/);
      },
    );

    await t.test('a worker that cannot install says why', async (t) => {
      await replaceAsset(t, browser, RELEASE_URL, { responseCode: 500 });
      const page = await startupPage(t, browser, '');
      const failure = await failureOf(browser, page);
      const installed = 'The service worker could not be installed.';
      const prefix = 'could not start: Error \\[error.shell.workerInstall\\]: ';
      assert.match(failure, new RegExp(`${prefix}${installed}`));
      assert.match(failure, /Service Worker: Release check: HTTP 500/);
    });
  },
);

test(
  'application starts and joins the mesh',
  { timeout: 120000 },
  async (t) => {
    const server = await harness.startCallServer(t);
    const browser = await launch(t);
    const tab = await harness.openAs(t, browser, 'ada');
    const { sessionId: session, browserContextId: context } = tab;
    const general = await harness.general();
    const names = JSON.stringify(NAMES);
    const state = await harness.run(
      browser,
      session,
      `const names = ${names};
    return {
      defined: names.every((name) => customElements.get(name)),
      messages: Boolean(document.querySelector('#chat-messages')),
      api: Boolean(app.api),
      connected: app.connected === true,
      peer: app.mesh.peers.has(app.deviceId),
      controller: Boolean(navigator.serviceWorker.controller),
      source: app.chat === '${general}' && app.windowOf(app.chat)?.loaded,
    };`,
    );
    assert.equal(state.defined, true);
    assert.equal(state.messages, true);
    assert.equal(state.api, true);
    assert.equal(state.connected, true);
    assert.equal(state.peer, true);
    assert.equal(state.controller, true);
    assert.equal(state.source, true);
    assert.equal(
      browser.errors.some((line) => /SyntaxError/.test(line)),
      false,
    );

    const first = '9.9.9';
    const next = '9.9.10';
    const worker = await attachWorker(browser);
    const run = (tab, body) => harness.run(browser, tab, body);
    const releaseOf = (tab) =>
      run(
        tab,
        `
    const manifest = await fetch('/manifest.json').then((r) => r.json());
    const css = getComputedStyle(document.documentElement);
    return {
      version: app.version,
      manifest: manifest.version,
      script: globalThis.__xxiiRelease,
      style: css.getPropertyValue('--test-release').trim().replaceAll("'", ''),
      html: document.querySelector('[name="test-release"]')?.content,
    };`,
      );
    const expected = (version) => ({
      version,
      manifest: version,
      script: version,
      style: version,
      html: version,
    });
    const opening = await releaseOf(session);
    let previous = null;
    let updated = null;

    await t.test(
      'deployment during asset download leaves the current release',
      async () => {
        const id = await harness.mockRelease(
          browser,
          worker,
          first,
          (url, text) =>
            url === '/default.css' ? `${text}\n/* next deployment */` : text,
        );
        await assert.rejects(run(session, 'return app.checkUpdate(true);'));
        assert.deepEqual(await releaseOf(session), opening);
        const names = await run(session, 'return caches.keys();');
        assert.ok(!names.includes(`${RELEASE_CACHE}-${id}`));
      },
    );

    await t.test(
      'active operations pin a tab while new tabs load a release',
      async () => {
        await run(session, 'app.callOpening = true;');
        await harness.mockRelease(browser, worker, first);
        previous = await openPage(browser, context);
        assert.deepEqual(await releaseOf(previous), expected(first));
        await harness.wait(
          browser,
          session,
          `return app.nextVersion === '${first}';`,
        );
        assert.deepEqual(await releaseOf(session), opening);
        const blocked = await run(
          session,
          `
      const { withFileWork } = await import('/files.js');
      const joining = app.canRestart();
      app.callOpening = false;
      app.callSession = {};
      await app.restart(true);
      const call = app.canRestart();
      app.callSession = null;
      const transfer = await withFileWork(async () => {
        await app.restart(true);
        return app.canRestart();
      });
      const host = app.composerView.mediaHost;
      host.append(document.createElement('div'));
      await app.restart(true);
      const recording = app.canRestart();
      host.replaceChildren();
      const { input } = app.composerView;
      input.value = 'unsaved draft';
      await app.restart(true);
      const draft = app.canRestart();
      input.value = '';
      app.callOpening = true;
      return { joining, call, transfer, recording, draft };
    `,
        );
        assert.deepEqual(blocked, {
          joining: false,
          call: false,
          transfer: false,
          recording: false,
          draft: false,
        });
        assert.deepEqual(await releaseOf(session), opening);
      },
    );

    await t.test(
      'slow releases apply after using the cached shell',
      async () => {
        const download = Promise.withResolvers();
        await harness.mockRelease(
          browser,
          worker,
          next,
          async (url, source) => {
            if (url === '/domain.js') await download.promise;
            return source;
          },
        );
        await run(previous, 'app.callOpening = true;');
        try {
          updated = await openPage(browser, context);
          assert.deepEqual(await releaseOf(updated), expected(first));
        } finally {
          download.resolve();
        }
        await harness.wait(
          browser,
          updated,
          `return app.version === '${next}';`,
        );
        assert.deepEqual(await releaseOf(updated), expected(next));
        assert.deepEqual(await releaseOf(previous), expected(first));
      },
    );

    await t.test(
      'interrupted installation recovers offline after worker restart',
      async () => {
        const started = Promise.withResolvers();
        const download = Promise.withResolvers();
        const id = await harness.mockRelease(
          browser,
          worker,
          '9.9.11',
          async (url, source) => {
            if (url === '/domain.js') {
              started.resolve();
              await download.promise;
            }
            return source;
          },
        );
        try {
          await harness.wait(browser, updated, 'return Boolean(app.api);');
          await run(updated, 'app.checkUpdate(true).catch(() => {});');
          await started.promise;
          const names = await run(updated, 'return caches.keys();');
          assert.ok(names.includes(`${RELEASE_CACHE}-${id}`));
          await stopServer(server);
          await browser.request('ServiceWorker.enable', {}, updated);
          await browser.request('ServiceWorker.stopAllWorkers', {}, updated);
          await browser.request('Fetch.disable', {}, worker).catch(() => {});
          assert.deepEqual(await releaseOf(previous), expected(first));
          await browser.evaluate(updated, 'globalThis.beforeReload = true;');
          await browser.request('Page.reload', {}, updated);
          const ready = `return !globalThis.beforeReload && app.api &&
          !app.connected && app.version === '${next}';`;
          await harness.wait(browser, updated, ready);
          assert.deepEqual(await releaseOf(updated), expected(next));
          const linked = await openPage(browser, context, '/?offline=1');
          await harness.wait(browser, linked, ready);
          assert.equal(
            await browser.evaluate(linked, 'location.search'),
            '?offline=1',
          );
          await harness.wait(
            browser,
            linked,
            `
          const names = await caches.keys();
          return !names.includes('${RELEASE_CACHE}-${id}');
        `,
          );
        } finally {
          download.resolve();
        }
      },
    );
  },
);

test(
  'a check asked while another runs reads the release manifest anew',
  { timeout: 120000 },
  async (t) => {
    await harness.startCallServer(t);
    const browser = await launch(t);
    const { sessionId: page } = await harness.openAs(t, browser, 'ada');
    const run = (body) => harness.run(browser, page, body);
    await run('app.callOpening = true; await app.api.cache.check();');
    const worker = await attachWorker(browser);
    const root = path.join(__dirname, '../application/static');
    const published = await fs.readFile(path.join(root, RELEASE_URL), 'utf8');
    const current = JSON.parse(published).id;
    const paused = Promise.withResolvers();
    const held = Promise.withResolvers();
    let releases = 0;
    const id = await harness.mockRelease(
      browser,
      worker,
      '9.9.9',
      async (url, source) => {
        if (url === RELEASE_URL && ++releases === 1) {
          paused.resolve();
          await held.promise;
          return published;
        }
        return source;
      },
    );
    await run('globalThis.firstCheck = app.api.cache.check();');
    await paused.promise;
    await run(`globalThis.secondCheck = app.api.cache.check();
      await app.api.cache.current();`);
    held.resolve();
    const ids = await run(`const checks = [firstCheck, secondCheck];
      return (await Promise.all(checks)).map((release) => release.id);`);
    assert.notEqual(current, id);
    assert.deepEqual(ids, [current, id]);
    assert.equal(releases, 2);
  },
);

test(
  'the previous release stays active until its client leaves',
  { timeout: 180000 },
  async (t) => {
    const legacyContract = 8;
    const prefix = `xxii.release.v${legacyContract}`;
    const legacyCache = `${prefix}-previous`;
    const legacyPath = '/legacy-shell';
    const legacyMeta = `${prefix}.meta`;
    const legacyRelease = '/release';
    const previousWorker = `
      self.addEventListener('install', (event) => {
        const install = async () => {
          const cache = await caches.open('${legacyCache}');
          await cache.put('${legacyPath}', new Response('previous release'));
          const meta = await caches.open('${legacyMeta}');
          await meta.put('${legacyRelease}',
            Response.json({ contract: ${legacyContract} }));
        };
        event.waitUntil(install());
      });
      self.addEventListener('activate', (event) => {
        event.waitUntil(self.clients.claim());
      });
      self.addEventListener('fetch', (event) => {
        if (new URL(event.request.url).pathname === '${legacyPath}') {
          event.respondWith(caches.match(event.request, {
            cacheName: '${legacyCache}',
          }));
        }
      });
    `;
    await harness.startCallServer(t);
    const browser = await launch(t);
    const page = await startupPage(t, browser, '');
    let mode = 'previous';
    const seen = [];
    const filePattern = (file) => ({
      urlPattern: `${ORIGIN}${file}*`,
      requestStage: 'Request',
    });
    const patterns = ['/worker.js', RELEASE_URL].map(filePattern);
    const enableFetch = (sessionId) =>
      browser.request('Fetch.enable', { patterns }, sessionId).catch(() => {});
    browser.on('Target.attachedToTarget', (event) => {
      const sessionId = event.sessionId;
      enableFetch(sessionId).finally(() => {
        browser
          .request('Runtime.runIfWaitingForDebugger', {}, sessionId)
          .catch(() => {});
      });
    });
    await browser.request('Target.setAutoAttach', {
      autoAttach: true,
      waitForDebuggerOnStart: false,
      flatten: true,
    });
    browser.on('Fetch.requestPaused', async (event, session) => {
      const { requestId, request } = event;
      const pathname = new URL(request.url).pathname;
      const fulfill = (code, body, mime) =>
        browser.request(
          'Fetch.fulfillRequest',
          {
            requestId,
            responseCode: code,
            responseHeaders: [{ name: 'Content-Type', value: mime }],
            body: Buffer.from(body).toString('base64'),
          },
          session,
        );
      seen.push(`${mode}:${pathname}`);
      try {
        if (pathname === RELEASE_URL && mode === 'fail') {
          await browser.request(
            'Fetch.failRequest',
            { requestId, errorReason: 'Failed' },
            session,
          );
        } else if (pathname === '/worker.js' && mode === 'previous') {
          await fulfill(200, previousWorker, 'text/javascript');
        } else {
          await browser.request(
            'Fetch.continueRequest',
            { requestId },
            session,
          );
        }
      } catch (error) {
        seen.push(error.message);
        await browser
          .request('Fetch.continueRequest', { requestId }, session)
          .catch(() => {});
      }
    });
    await enableFetch(page.sessionId);
    await browser.request('Fetch.enable', { patterns }).catch(() => {});
    await page.navigate();
    const until = async (expression, timeout = 45000) => {
      const deadline = Date.now() + timeout;
      let value;
      while (Date.now() < deadline) {
        value = await browser
          .evaluate(page.sessionId, expression)
          .catch(() => false);
        if (value) return value;
        await new Promise((resolve) => {
          setTimeout(resolve, 100);
        });
      }
      const pageText = await browser
        .evaluate(
          page.sessionId,
          `(async () => {
            const names = await caches.keys();
            const reg = await navigator.serviceWorker.getRegistration();
            const state = [reg?.installing?.state, reg?.waiting?.state,
              reg?.active?.state].join(',');
            const text = document.body?.innerText ?? '';
            const controlled = Boolean(navigator.serviceWorker.controller);
            return location.href + ' ' + state + ' controlled=' + controlled +
              ' ' + names.join(' ') + ' ' + text;
          })()`,
        )
        .catch((error) => error.message);
      const logs = browser.logs.slice(-8).join(' | ');
      const requests = seen.join(' ');
      throw new Error(
        `Timed out: ${expression}\n${pageText}\n${logs}\n${requests}`,
      );
    };
    const legacyState = `(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg?.active || reg.installing || reg.waiting) return false;
      if (!navigator.serviceWorker.controller) return false;
      const names = await caches.keys();
      return {
        legacy: names.includes('${legacyCache}'),
        release: names.some((name) => name.startsWith('${RELEASE_CACHE}-')),
      };
    })()`;
    const legacy = await until(legacyState);
    assert.equal(legacy.legacy, true);
    assert.equal(legacy.release, false);
    const releaseState = `(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg?.active || reg.installing) return false;
      if (!navigator.serviceWorker.controller) return false;
      const names = await caches.keys();
      return {
        release: names.some((name) => name.startsWith('${RELEASE_CACHE}-')),
        legacy: names.includes('${legacyCache}'),
        waiting: Boolean(reg.waiting),
      };
    })()`;
    const requestUpdate = `(() => {
      navigator.serviceWorker.getRegistration().then((registration) => {
        registration.update().catch(() => {});
      });
      return true;
    })()`;
    mode = 'fail';
    await page.evaluate(requestUpdate);
    const failedAt = Date.now() + 45000;
    let failed = null;
    while (Date.now() < failedAt) {
      if (seen.includes(`fail:${RELEASE_URL}`)) {
        failed = await page.evaluate(releaseState).catch(() => null);
        const kept = failed?.legacy && !failed.release && !failed.waiting;
        if (kept) break;
      }
      failed = null;
      await new Promise((resolve) => {
        setTimeout(resolve, 100);
      });
    }
    assert.equal(failed?.legacy, true);
    assert.equal(failed?.release, false);
    assert.equal(failed?.waiting, false);
    const legacyPage = `
      fetch('${legacyPath}').then((response) => response.text())
    `;
    assert.equal(await page.evaluate(legacyPage), 'previous release');
    mode = 'next';
    await page.evaluate(requestUpdate);
    const installed = await until(
      `(async () => {
        const state = await ${releaseState};
        if (!state || !state.waiting || !state.legacy || !state.release) {
          return false;
        }
        return true;
      })()`,
      90000,
    );
    assert.equal(installed, true);
    assert.equal(await page.evaluate(legacyPage), 'previous release');
    const previousContract = await page.evaluate(`
      caches.match('${legacyRelease}', { cacheName: '${legacyMeta}' })
        .then((response) => response.json())
        .then(({ contract }) => contract)
    `);
    assert.equal(previousContract, legacyContract);
    const activated = Promise.withResolvers();
    let waiting;
    browser.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
      for (const { scriptURL, status, versionId } of versions) {
        if (scriptURL !== `${ORIGIN}/worker.js`) continue;
        if (status === 'installed') waiting = versionId;
        if (versionId === waiting && status === 'activated') {
          activated.resolve();
        }
      }
    });
    await page.send('ServiceWorker.enable', {});
    await page.send('Page.navigate', { url: 'about:blank' });
    await until(`location.href === 'about:blank'`, 15000);
    await activated.promise;
    await page.navigate('/');
    const ready = await until(
      `(async () => {
        if (document.querySelector('script[src="/bootstrap.js"]')) return false;
        if (!customElements.get('xxii-app')) return false;
        const { app } = await import('/domain.js');
        if (!app.api) return false;
        const { WORKER_CONTRACT } = await import('/release-contract.js');
        const release = await app.api.cache.current();
        const names = await caches.keys();
        const cached = names.includes('${RELEASE_CACHE}-' + release.id);
        const previous = await fetch('${legacyPath}').then((res) => res.text());
        return release.contract === WORKER_CONTRACT && cached &&
          previous !== 'previous release';
      })()`,
      90000,
    );
    assert.equal(ready, true);
    await harness.acceptPerson(browser, page.sessionId);
    const pairAction = 'xxii-settings-devices button[data-mode="link"]';
    await harness.run(browser, page.sessionId, 'app.openSettings("profile");');
    await harness.wait(
      browser,
      page.sessionId,
      `const button = document.querySelector('${pairAction}');
        return button && button.getClientRects().length && !button.disabled;`,
    );
    await harness.run(
      browser,
      page.sessionId,
      `document.querySelector('${pairAction}').click();`,
    );
    await harness.wait(
      browser,
      page.sessionId,
      'return Boolean(document.querySelector("xxii-pairing .pairing-qr"));',
    );
  },
);
