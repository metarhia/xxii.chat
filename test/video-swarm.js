'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const harness = require('./harness.js');
const { openTab, fixture } = require('./recording-edit-fixture.js');

const q = JSON.stringify;

const openViewer = async (browser, url) => {
  const { browserContextId } = await browser.request(
    'Target.createBrowserContext',
  );
  const { targetId } = await browser.request('Target.createTarget', {
    url: 'about:blank',
    browserContextId,
  });
  const { sessionId } = await browser.request('Target.attachToTarget', {
    targetId,
    flatten: true,
  });
  await browser.request('Page.enable', {}, sessionId);
  await browser.request(
    'Page.addScriptToEvaluateOnNewDocument',
    {
      source: `window.videoPeerMethods = [];
      window.addEventListener('load', async () => {
        const { videoClient } = await import('/video-pieces.js');
        const worker = await videoClient();
        await worker.load('peertransfer');
        worker.api.peertransfer.on('request', ({ method, args }) => {
          let length = 0;
          for (const [start, end] of args.ranges ?? []) length += end - start;
          window.videoPeerMethods.push([method, length]);
        });
      }, { once: true });`,
    },
    sessionId,
  );
  await browser.request('Page.navigate', { url }, sessionId);
  const run = (body) =>
    browser.evaluate(
      sessionId,
      `(async () => {
    const video = document.querySelector('#watch-player');
    const status = document.querySelector('#watch-status');
    const keep = document.querySelector('#watch-keep');
    ${body}
  })()`,
    );
  const wait = async (condition) => {
    const deadline = Date.now() + 25000;
    while (Date.now() < deadline) {
      if (await run(`return ${condition};`).catch(() => false)) return;
      await delay(100);
    }
    const status = await run('return status?.textContent;');
    assert.fail(`Timed out waiting for ${condition}. Watch status: ${status}`);
  };
  return { run, wait, sessionId };
};

test(
  'video watch link can stream from a viewer after the publisher leaves',
  {
    timeout: 140000,
  },
  async (t) => {
    const server = await harness.startCallServer(t);
    const browser = await harness.launch(t, harness.MEDIA_FLAGS);
    const owner = await openTab(browser);
    const expected = await owner.run(`
    const { PIECE_BYTES } = await import('/video-pieces.js');
    const media = await (${fixture})('video/mp4');
    const padding = new Uint8Array(3 * PIECE_BYTES);
    new DataView(padding.buffer).setUint32(0, padding.length);
    padding.set(new TextEncoder().encode('free'), 4);
    for (let i = 8; i < padding.length; i++) padding[i] = i % 251;
    const file = new File([media, padding], 'Swarm clip.mp4', {
      type: 'video/mp4',
    });
    const data = new DataTransfer();
    data.items.add(file);
    document.querySelector('#recordings-btn').click();
    const input = document.querySelector('#recordings-files');
    input.files = data.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    const start = 2 * PIECE_BYTES - 10;
    const end = start + 20;
    const bytes = await file.slice(start, end + 1).arrayBuffer();
    return { start, end, size: file.size, bytes: [...new Uint8Array(bytes)] };
  `);
    await owner.wait('return document.querySelector(".recording-more");');
    await owner.run(`
    document.querySelector('.recording-more').click();
    document.querySelector('.recording-menu [data-action="share"]').click();
  `);
    await owner.wait(
      'return document.querySelector(".video-share input").value;',
    );
    const link = await owner.run(`
    return document.querySelector('.video-share input').value;
  `);
    assert.match(new URL(link).hash, /^#[a-f0-9]{64}\.[a-f0-9]{64}$/);
    const viewer = await openViewer(browser, link);
    await viewer.wait('video?.videoWidth === 128 && !keep.hidden');
    await viewer.wait(
      'document.querySelector("#watch-later")?.disabled === false',
    );
    await viewer.wait(
      `/(Direct connection|Through a relay), peer not verified/.test(
        document.querySelector('#watch-protection').textContent)`,
    );
    const protection = await viewer.run(`
    const notice = document.querySelector('#watch-protection');
    const warning = notice.querySelector('.protection-warning');
    return { hidden: warning.hidden, text: warning.textContent,
      level: notice.dataset.level };
  `);
    assert.equal(protection.hidden, false);
    assert.match(protection.text, /^Unencrypted connection to 127.0.0.1/);
    assert.equal(protection.level, 'warning');
    assert.deepEqual(
      await viewer.run(`
    const view = video.closest('xxii-watch');
    const parent = view.parentNode;
    const next = view.nextSibling;
    const watchLater = view.querySelector('#watch-later');
    const actions = [];
    const remember = ({ detail }) => actions.push(detail);
    view.addEventListener('xxii-watch-action', remember);
    try {
      view.remove();
      watchLater.click();
      const detached = watchLater.getAttribute('aria-pressed');
      parent.insertBefore(view, next);
      for (let move = 0; move < 2; move++) {
        view.remove();
        parent.insertBefore(view, next);
      }
      watchLater.click();
      return { detached, actions: [...actions],
        sameVideo: view.querySelector('video') === video };
    } finally {
      if (!view.isConnected) parent.insertBefore(view, next);
      view.removeEventListener('xxii-watch-action', remember);
    }`),
      {
        detached: 'false',
        actions: ['later'],
        sameVideo: true,
      },
    );
    const later = 'document.querySelector("#watch-later")';
    await viewer.wait(`${later}.ariaPressed === 'true'`);
    await viewer.run(`${later}.click();`);
    await viewer.wait(`${later}.ariaPressed === 'false'`);
    await viewer.run('keep.click();');
    await viewer.wait('keep.textContent === "copy saved"');
    const methods = await viewer.run('return window.videoPeerMethods;');
    assert.ok(methods.some(([method]) => method === 'manifest'));
    assert.ok(
      methods.some(
        ([method, length]) => method === 'readRanges' && length === 512 * 1024,
      ),
    );
    await viewer.wait('status.textContent.split(" · ").includes("1 peer")');

    await owner.run('document.querySelector("[data-share=stop]").click();');
    await viewer.wait('status.textContent.includes("0 peers")');
    await browser.request('Page.reload', {}, viewer.sessionId);
    await viewer.wait('video?.videoWidth === 128 && keep.disabled');
    const next = await openViewer(browser, link);
    await next.wait('video?.videoWidth === 128');
    await next.run('await video.play();');
    await next.wait('video.currentTime > 0');
    const actual = await viewer.run(`
    video.pause();
    const worker = navigator.serviceWorker;
    let bridged = false;
    const onRange = ({ data }) => {
      if (data?.type === 'xxii:video-range') bridged = true;
    };
    worker.addEventListener('message', onRange);
    try {
      const range = ${q(`bytes=${expected.start}-${expected.end}`)};
      const headers = { Range: range };
      const response = await fetch(video.src, { headers });
      const head = await fetch(video.src, { method: 'HEAD', headers });
      const unrelated = new URL(video.src);
      unrelated.pathname = '/shared-video/' + '0'.repeat(64);
      const denied = await fetch(unrelated);
      return {
        status: response.status,
        range: response.headers.get('Content-Range'),
        bytes: [...new Uint8Array(await response.arrayBuffer())],
        head: [head.status, head.headers.get('Content-Range'),
          (await head.arrayBuffer()).byteLength],
        denied: denied.status,
        bridged,
      };
    } finally {
      worker.removeEventListener('message', onRange);
    }
  `);
    const range = `bytes ${expected.start}-${expected.end}/${expected.size}`;
    assert.deepEqual(actual, {
      status: 206,
      range,
      bytes: expected.bytes,
      head: [206, range, 0],
      denied: 404,
      bridged: false,
    });
    await harness.stopServer(server);
    await browser.request('Page.reload', {}, viewer.sessionId);
    await viewer.wait('video?.videoWidth === 128 && keep.disabled');
    const deepLink = new URL(link);
    deepLink.searchParams.set('t', '0.1');
    deepLink.searchParams.set('chat', 'general');
    deepLink.searchParams.set('message', 'shared-video');
    const navigate = { url: deepLink.href };
    await browser.request('Page.navigate', navigate, viewer.sessionId);
    await viewer.wait(`document.readyState === 'complete' &&
      location.search === ${q(deepLink.search)}`);
    assert.equal(await viewer.run('return video?.id;'), 'watch-player');
    await viewer.wait(`video?.videoWidth === 128 && keep.disabled &&
      !video.seeking && Math.abs(video.currentTime - 0.1) < 0.01`);
    assert.equal(
      await viewer.run(`
        const discuss = document.querySelector('#watch-discuss');
        return discuss.hidden ? '' : discuss.getAttribute('href');`),
      '/?chat=general&message=shared-video&at=0.1',
    );
    assert.deepEqual(browser.errors, []);
  },
);
