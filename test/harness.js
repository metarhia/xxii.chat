'use strict';

const dgram = require('node:dgram');
const fsSync = require('node:fs');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { nodeAdmin } = require('./fixtures/multi-device/session-client.js');
const { connectAs } = require('./fixtures/multi-device/node-client.js');
const {
  RELEASE_CACHE,
  RELEASE_URL,
} = require('../application/static/release-contract.js');

const CHROME = process.env.CHROME_BIN ?? '/usr/bin/google-chrome';
const CHROME_START_MS = 30000;
const COMMAND_MS = 60000;
const SERVER_START_MS = 60000;
const LOCK_WAIT_MS = 60000;
const ROOT = path.join(__dirname, '..');
const RESERVE_FLAG = '--reserve-ports';
const APP_FLAG = '--app-tests';
const SERVE_FLAG = '--serve-fixture';
const APP_ATTEMPTS = 4;
const APP_PARALLEL = 4;
const APP_FILE_MS = 300000;
const APP_KILL_MS = 5000;

let apiPort = 0;
let icePort = 0;
let activeServer = null;
let ORIGIN = '';
const GENERAL_SALT = Buffer.from('xxii general 16b').toString('base64url');
const MEDIA_FLAGS = [
  '--use-fake-ui-for-media-stream',
  '--use-fake-device-for-media-stream',
  '--auto-accept-this-tab-capture',
  '--auto-select-desktop-capture-source=Entire screen',
  '--autoplay-policy=no-user-gesture-required',
];
const CALL_FLAGS = MEDIA_FLAGS.concat([
  '--disable-features=WebRtcHideLocalIpsWithMdns',
]);
const READY =
  'return app.connected === true && app.mesh.peers.has(app.deviceId);';
const READY_SW = `return app.connected && navigator.serviceWorker.controller &&
  app.mesh.peers.has(app.deviceId);`;
const JOIN = `const button = document.querySelector(
  '#prejoin [data-action=join]');
  if (!button) throw new Error('no join');
  button.click();
  return true;`;
const JOINED = `const phase = app.callSession ? app.callSession.phase : '';
  if (phase !== 'joined') throw new Error(phase);
  return true;`;

const mediaFlow = (endpoint) => `const remote = ${JSON.stringify(endpoint)};
  const session = app.callSession;
  if (session?.phase !== 'joined' || session.linkCount !== 1) return false;
  const mic = session.receiver(remote, 'mic');
  const sources = mic?.getSynchronizationSources() ?? [];
  const sound = sources.some(({ audioLevel }) => audioLevel > 0);
  const audio = app.callStage.audios.get(remote);
  const playing = audio && !audio.paused && !audio.muted && audio.volume > 0;
  const tile = '#call-view [data-endpoint="' + remote + '"]';
  const video = document.querySelector(tile + ' video');
  const width = video?.videoWidth ?? 0;
  if (sound && playing && width && !video.paused) return true;
  throw new Error('sound ' + sound + ' playing ' + playing +
    ' width ' + width);`;

const STARTUP_MARK = 'XXII Chat could not start';
const WORKER_LINES = 40;
const isSiteWorker = ({ type, url }) =>
  type === 'service_worker' && /^https?:/.test(url);

const consoleText = ({ args = [] }) =>
  args.map((arg) => arg.value ?? arg.description ?? '').join(' ');

const exceptionText = ({ exceptionDetails }) =>
  exceptionDetails.exception?.description ?? exceptionDetails.text;

class BrowserProtocol {
  #socket = null;
  #id = 0;
  #pending = new Map();
  #listeners = new Map();
  #workers = new Set();
  errors = [];
  logs = [];
  network = [];
  workerLogs = [];
  startups = new Map();

  constructor(socket) {
    this.#socket = socket;
    socket.addEventListener('close', () => this.#disconnect());
    socket.addEventListener('message', ({ data }) => {
      const message = JSON.parse(data);
      this.#record(message);
      const listener = this.#listeners.get(message.method);
      if (listener) listener(message.params, message.sessionId);
      const request = this.#pending.get(message.id);
      if (!request) return;
      this.#pending.delete(message.id);
      clearTimeout(request.timer);
      if (message.error) request.reject(new Error(message.error.message));
      else request.resolve(message.result);
    });
  }

  #created({ targetInfo }) {
    if (!isSiteWorker(targetInfo)) return;
    const { targetId } = targetInfo;
    const attach = { targetId, flatten: true };
    this.request('Target.attachToTarget', attach).catch(() => {});
  }

  #attached({ sessionId, targetInfo }) {
    if (!isSiteWorker(targetInfo)) return;
    this.#workers.add(sessionId);
    this.request('Runtime.enable', {}, sessionId).catch(() => {});
  }

  #worker({ method, params }) {
    if (method === 'Runtime.exceptionThrown') {
      this.workerLogs.push(exceptionText(params));
    }
    if (method === 'Runtime.consoleAPICalled') {
      this.workerLogs.push(`${params.type}: ${consoleText(params)}`);
    }
    this.workerLogs.splice(0, this.workerLogs.length - WORKER_LINES);
  }

  #record(message) {
    if (message.method === 'Target.targetCreated') {
      this.#created(message.params);
    }
    if (message.method === 'Target.attachedToTarget') {
      this.#attached(message.params);
    }
    if (message.method === 'Target.detachedFromTarget') {
      this.#workers.delete(message.params.sessionId);
    }
    if (this.#workers.has(message.sessionId)) return void this.#worker(message);
    if (message.method === 'Runtime.exceptionThrown') {
      this.errors.push(exceptionText(message.params));
    }
    if (message.method === 'Runtime.consoleAPICalled') {
      const { type } = message.params;
      const text = consoleText(message.params);
      this.logs.push(`${type}: ${text}`);
      if (this.logs.length > 40) this.logs.shift();
      if (type === 'error' && text.startsWith(STARTUP_MARK)) {
        this.startups.set(message.sessionId, text);
      }
    }
    if (message.method === 'Network.loadingFailed') {
      const reason = message.params.errorText || 'network failed';
      this.network.push(reason);
    }
    if (message.method === 'Network.responseReceived') {
      const { response } = message.params;
      const status = response?.status ?? 0;
      if (status >= 400) this.network.push(`${status} ${response.url}`);
    }
    if (message.method === 'Log.entryAdded') {
      const entry = message.params.entry;
      if (entry.level === 'error') this.logs.push(`log: ${entry.text}`);
    }
  }

  on(method, listener) {
    this.#listeners.set(method, listener);
  }

  request(method, params = {}, sessionId = undefined) {
    if (this.#socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('Browser connection is closed'));
    }
    const id = ++this.#id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`Browser command timed out: ${method}`));
      }, COMMAND_MS);
      this.#pending.set(id, { resolve, reject, timer });
      this.#socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }

  async evaluate(sessionId, expression) {
    const params = { expression, awaitPromise: true, returnByValue: true };
    const result = await this.request('Runtime.evaluate', params, sessionId);
    const { exceptionDetails } = result;
    if (exceptionDetails) {
      const description = exceptionDetails.exception?.description;
      throw new Error(description ?? JSON.stringify(exceptionDetails));
    }
    return result.result.value;
  }

  #disconnect() {
    for (const { timer, reject } of this.#pending.values()) {
      clearTimeout(timer);
      reject(new Error('Browser connection is closed'));
    }
    this.#pending.clear();
  }

  close() {
    this.#disconnect();
    this.#socket.close();
  }
}

const ASK_ACCESS = `
    const canRequestAccess = app.connected && app.api?.admission && app.userId;
    if (canRequestAccess && globalThis.__xxiiAsked !== app.userId) {
      globalThis.__xxiiAsked = app.userId;
      const { admission } = app.api;
      const asked = await admission.request({ note: '' }).catch(() => null);
      if (!asked) delete globalThis.__xxiiAsked;
      const until = Date.now() + 5000;
      let state = asked?.state;
      while (state === 'requested' && Date.now() < until) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        const found = await admission.state().catch(() => null);
        if (found?.state === 'accepted' && app.connected) state = 'accepted';
      }
    }`;

const script = (body) =>
  `(async () => {
    if (!document.querySelector('xxii-app')) return false;
    const { app } = await import('/domain.js');
    if (app.api && app.userId && globalThis.__xxiiTestNick) {
      const nick = globalThis.__xxiiTestNick;
      delete globalThis.__xxiiTestNick;
      app.syncUsername(nick);
    }
    ${ASK_ACCESS}
    const chatComposer = document.querySelector('xxii-chat-composer');
    const composerPart = (selector) => chatComposer.querySelector(selector);
    ${body}
  })()`;

const BLOCKED_PORTS = [0, 3478, 8000, 8001];

const closeBound = (socket) =>
  new Promise((resolve) => {
    socket.close(() => resolve());
  });

const bindUdp = () =>
  new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    socket.once('error', reject);
    socket.bind({ port: 0, address: '0.0.0.0' }, () => {
      resolve({ socket, port: socket.address().port });
    });
  });

const holdTcp = (port) =>
  new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => {
      server.close();
      resolve(null);
    });
    const options = { port, host: '0.0.0.0', exclusive: true };
    server.listen(options, () => resolve(server));
  });

const takePort = async (excluded) => {
  for (let attempt = 0; attempt < 20; attempt++) {
    const udp = await bindUdp();
    const port = udp.port;
    const listed = BLOCKED_PORTS.includes(port);
    const skipped = listed || excluded.includes(port);
    if (skipped) {
      await closeBound(udp.socket);
      continue;
    }
    const tcp = await holdTcp(port);
    if (!tcp) {
      await closeBound(udp.socket);
      continue;
    }
    return { port, udp: udp.socket, tcp };
  }
  throw new Error('No free port');
};

const releaseHeld = async (held) => {
  await closeBound(held.udp);
  await closeBound(held.tcp);
};

const reservePort = async () => {
  const held = await takePort([]);
  await releaseHeld(held);
  return held.port;
};

const reservePair = async (excluded = []) => {
  const first = await takePort(excluded);
  let second;
  try {
    second = await takePort(excluded.concat(first.port));
  } catch (error) {
    await releaseHeld(first);
    throw error;
  }
  await releaseHeld(first);
  await releaseHeld(second);
  return [first.port, second.port];
};

const PORT_ROOT = process.env.XXII_PORT_ROOT ?? os.tmpdir();
const REGISTRY = path.join(PORT_ROOT, 'xxii-port-registry.json');
const LOCK = path.join(PORT_ROOT, 'xxii-port-lock');

const sleepSync = (ms) => {
  const idle = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(idle, 0, 0, ms);
};

const isAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const lockPid = () => {
  try {
    const file = path.join(LOCK, 'pid');
    return Number(fsSync.readFileSync(file, 'utf8'));
  } catch {
    return 0;
  }
};

const lockStale = () => {
  const pid = lockPid();
  if (pid && isAlive(pid)) return false;
  try {
    const stat = fsSync.statSync(LOCK);
    return Date.now() - stat.mtimeMs > 1000;
  } catch {
    return true;
  }
};

const acquireLock = () => {
  const deadline = Date.now() + LOCK_WAIT_MS;
  while (Date.now() < deadline) {
    try {
      fsSync.mkdirSync(LOCK);
      fsSync.writeFileSync(path.join(LOCK, 'pid'), `${process.pid}`);
      return;
    } catch {
      if (lockStale()) {
        fsSync.rmSync(LOCK, { recursive: true, force: true });
        continue;
      }
      sleepSync(25);
    }
  }
  throw new Error('Port lock timed out');
};

const releaseLock = () => {
  fsSync.rmSync(LOCK, { recursive: true, force: true });
};

const readRegistry = () => {
  try {
    const data = JSON.parse(fsSync.readFileSync(REGISTRY, 'utf8'));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
};

const writeRegistry = (entries) => {
  fsSync.writeFileSync(REGISTRY, JSON.stringify(entries));
};

const liveEntries = () => readRegistry().filter((entry) => isAlive(entry.pid));

const rememberPorts = (ports) => {
  const live = liveEntries().filter((entry) => entry.pid !== process.pid);
  const taken = new Set(live.flatMap((entry) => entry.ports));
  if (ports.some((port) => taken.has(port))) return false;
  live.push({ pid: process.pid, ports });
  writeRegistry(live);
  return true;
};

const releaseClaim = () => {
  try {
    fsSync.mkdirSync(LOCK);
  } catch {
    return;
  }
  try {
    const live = readRegistry().filter((entry) => entry.pid !== process.pid);
    const current = live.filter((entry) => isAlive(entry.pid));
    writeRegistry(current);
  } finally {
    releaseLock();
  }
};

const portFree = (port) =>
  new Promise((resolve) => {
    const server = net.createServer();
    let settled = false;
    const finish = (free) => {
      if (settled) return;
      settled = true;
      if (!server.listening) {
        resolve(free);
        return;
      }
      server.close(() => resolve(free));
    };
    server.once('error', () => finish(false));
    const options = { port, host: '0.0.0.0', exclusive: true };
    server.listen(options, () => finish(true));
  });

const listenPattern = (port) => new RegExp(`Listen port ${port}([^0-9]|$)`);

const waitForPorts = async (ports) => {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const states = await Promise.all(ports.map(portFree));
    if (states.every(Boolean)) return true;
    await delay(40);
  }
  return false;
};

const concretePort = (environment, name, fallback) => {
  if (!Object.hasOwn(environment, name)) return `${fallback}`;
  const text = `${environment[name]}`;
  const missing = text === '' || text === '0' || text === 'undefined';
  if (missing) return `${fallback}`;
  return text;
};

const cleanups = new WeakMap();

const defer = (t, task, stage = 'clients') => {
  let steps = cleanups.get(t);
  if (!steps) {
    const all = new AsyncDisposableStack();
    steps = {
      folders: all.use(new AsyncDisposableStack()),
      servers: all.use(new AsyncDisposableStack()),
      clients: all.use(new AsyncDisposableStack()),
    };
    cleanups.set(t, steps);
    t.after(() => all.disposeAsync());
  }
  steps[stage].defer(task);
};

const temporary = (t, prefix, root = os.tmpdir()) => {
  t.signal?.throwIfAborted();
  const dir = fsSync.mkdtempSync(path.join(root, prefix));
  const remove = { recursive: true, force: true, maxRetries: 5 };
  defer(t, () => fs.rm(dir, remove), 'folders');
  return dir;
};

const openDesk = async (server, origin) => {
  const admin = await connectAs(origin, await nodeAdmin());
  server.xxiiDesk = admin;
  const { admission } = admin.api;
  const accept = (userId) =>
    admission.accept({ userId }).catch(() => undefined);
  admission.on('changed', ({ userId, state }) => {
    if (state === 'requested') accept(userId);
  });
  const { items } = await admission.list({ state: 'requested' });
  for (const { userId } of items) await accept(userId);
  return admin;
};

// `general` of every test node: an open chat the node administrator
// founds with a fixed salt and lists in the catalogue
let general = null;
const generalOf = () => {
  general ??= (async () => {
    const admin = await nodeAdmin();
    const entry = await import('../application/static/chat-entry.js');
    const founder = admin.userId;
    const founding = {
      mode: 'open',
      writers: 'all',
      founder,
      salt: GENERAL_SALT,
    };
    const id = await entry.chatIdOf(founding);
    return { scope: `chat:open:${id}`, founding, entry, admin };
  })();
  return general;
};

const foundGeneral = async (desk) => {
  const { scope, founding, entry, admin } = await generalOf();
  const { deviceId, keys } = admin.devices.a;
  const add = [{ userId: admin.userId, role: 'owner' }];
  const made = await entry.createListEntry({
    scope,
    userId: admin.userId,
    deviceId,
    signPrivate: keys.signPrivate,
    type: 'members',
    body: { prior: 0, add, remove: [], founding },
  });
  await desk.load('chats');
  const { chats } = desk.api;
  const { results } = await chats.append({ chat: scope, ops: [made.text] });
  const { status, code } = results[0];
  const isFounded = status === 'stored' || code === 'entry/prior';
  if (!isFounded) throw new Error(`general was not founded: ${code}`);
  await chats.list({ chat: scope, shown: true });
};

const closeDesk = (server) => {
  server.xxiiDesk?.close();
  server.xxiiDesk = null;
};

const ended = (child) =>
  child.exitCode !== null || child.signalCode !== null || !child.pid;

const stopChild = async (child, signal, ms) => {
  const timer = setTimeout(() => child.kill('SIGKILL'), ms);
  try {
    if (ended(child)) return;
    const exited = once(child, 'exit');
    child.kill(signal);
    await exited;
  } finally {
    clearTimeout(timer);
    child.stdout?.destroy();
    child.stderr?.destroy();
  }
};

const stopServer = async (server) => {
  try {
    closeDesk(server);
  } finally {
    await stopChild(server, 'SIGINT', 8000);
    await waitForPorts(server.xxiiPorts);
  }
};

const tlsTextOf = (environment) => {
  const raw = environment.XXII_TURN_TLS_PORT;
  if (raw === undefined || `${raw}` === '') return '';
  return `${raw}`;
};

const spawnServer = async (t, dataPath, environment) => {
  const apiText = concretePort(environment, 'XXII_PORT', apiPort);
  const iceText = concretePort(environment, 'XXII_ICE_PORT', icePort);
  const tlsText = tlsTextOf(environment);
  const ports = [Number(apiText), Number(iceText)];
  if (tlsText !== '') ports.push(Number(tlsText));
  const ready = await waitForPorts(ports);
  if (!ready) {
    const both = `${apiText} and ${iceText}`;
    const listed = tlsText === '' ? both : `${both}, ${tlsText}`;
    const message = `Ports ${listed} are still in use`;
    throw new Error(message);
  }
  const admin = await nodeAdmin();
  const env = {
    ...process.env,
    XXII_NODE_ADMINS: admin.userId,
    XXII_TEST_ADMIN: JSON.stringify(admin.texts()),
    ...environment,
    MODE: 'prod',
    XXII_BIND_HOST: '127.0.0.1',
    XXII_ICE_BIND_HOST: environment.XXII_ICE_BIND_HOST ?? '',
    XXII_PORT: apiText,
    XXII_ICE_PORT: iceText,
    XXII_DATA: dataPath,
  };
  if (Object.hasOwn(environment, 'MODE')) env.MODE = environment.MODE;
  delete env.NODE_TEST_CONTEXT;
  const stdio = ['ignore', 'pipe', 'pipe', 'ipc'];
  const options = { cwd: ROOT, env, stdio };
  t.signal?.throwIfAborted();
  const server = spawn(process.execPath, [__filename, SERVE_FLAG], options);
  server.xxiiPorts = ports;
  server.xxiiData = dataPath;
  defer(t, () => stopServer(server), 'servers');
  await once(server, 'spawn');
  let output = '';
  server.xxiiLog = () => output;
  const texts = [apiText, iceText, tlsText].filter((text) => text !== '');
  const patterns = texts.map(listenPattern);
  let timer = null;
  const isStarted = await new Promise((resolve) => {
    const collect = (data) => {
      output += data.toString();
      if (patterns.every((pattern) => pattern.test(output))) resolve(true);
    };
    server.stdout.on('data', collect);
    server.stderr.on('data', collect);
    server.once('exit', () => resolve(false));
    timer = setTimeout(() => resolve(false), SERVER_START_MS);
  });
  clearTimeout(timer);
  try {
    if (!isStarted) throw new Error('Server did not start');
    const origin = `http://127.0.0.1:${apiText}`;
    await foundGeneral(await openDesk(server, origin));
    return server;
  } catch (error) {
    await stopServer(server);
    throw new Error(`${error.message}:\n${output.slice(-4000)}`);
  }
};

const startCallServer = async (t, environment = {}, directory) => {
  const dataPath = directory ?? temporary(t, 'xxii-data-');
  let last = new Error('Server did not start');
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const server = await spawnServer(t, dataPath, environment);
      activeServer = server;
      return server;
    } catch (error) {
      last = error;
      const busy = `${error.message}`.includes('EADDRINUSE');
      const held = `${error.message}`.includes('still in use');
      if (!busy && !held) throw error;
      await delay(500);
    }
  }
  throw last;
};

const acceptAccount = async (account, origin = ORIGIN) => {
  const [label] = Object.keys(account.devices);
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const client = await connectAs(origin, account, label);
    try {
      const { admission } = client.api;
      const { state } = await admission.state();
      if (state === 'accepted') return;
      if (state === 'unknown') await admission.request({ note: '' });
    } finally {
      client.close();
    }
    await delay(100);
  }
  throw new Error(`The node did not accept ${account.userId}`);
};

const launch = async (t, extra = [], env = null) => {
  const profile = temporary(t, 'xxii-chrome-');
  const chromeArgs = [
    '--headless=new',
    '--lang=en-US',
    '--disable-background-networking',
    '--host-resolver-rules=MAP fonts.googleapis.com ~NOTFOUND',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--disable-gpu',
    '--no-proxy-server',
    '--no-first-run',
    '--no-default-browser-check',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
  ];
  const args = chromeArgs.concat(extra, 'about:blank');
  const stdio = ['ignore', 'ignore', 'pipe'];
  const chromeEnv = { ...process.env, TMPDIR: profile, ...env };
  delete chromeEnv.DBUS_SESSION_BUS_ADDRESS;
  delete chromeEnv.NODE_TEST_CONTEXT;
  const options = { stdio, env: chromeEnv };
  const chrome = spawn(CHROME, args, options);
  const stop = () => stopChild(chrome, 'SIGTERM', 2000);
  defer(t, stop);
  await once(chrome, 'spawn');
  const stderr = { text: '' };
  chrome.stderr.on('data', (chunk) => {
    stderr.text += chunk.toString();
  });
  const file = path.join(profile, 'DevToolsActivePort');
  const logged = /DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/\S+)/;
  const deadline = Date.now() + CHROME_START_MS;
  while (Date.now() < deadline) {
    const found = stderr.text.match(logged);
    let url = found ? found[1] : '';
    if (!url) {
      const data = await fs.readFile(file, 'utf8').catch(() => '');
      const lines = data.trim().split('\n');
      if (lines.length >= 2 && lines[0] && lines[1]) {
        url = `ws://127.0.0.1:${lines[0]}${lines[1]}`;
      }
    }
    if (url) {
      const socket = new WebSocket(url);
      const browser = new BrowserProtocol(socket);
      defer(t, () => browser.close());
      const signal = AbortSignal.timeout(CHROME_START_MS);
      await once(socket, 'open', { signal });
      await browser.request('Target.setDiscoverTargets', {
        discover: true,
        filter: [{ type: 'service_worker' }],
      });
      browser.stderrText = () => stderr.text;
      browser.stopChrome = stop;
      return browser;
    }
    if (ended(chrome)) break;
    await delay(40);
  }
  throw new Error(`Chrome did not start\n${stderr.text}`);
};

const run = (browser, session, body) => browser.evaluate(session, script(body));

const FATAL = new RegExp(
  [
    'Failed to fetch dynamically imported module',
    'chrome-error://',
    'Failed to register a ServiceWorker',
    'Service worker setup failed',
    'SyntaxError',
    'Asset /\\S+ (failed|returned)',
  ].join('|'),
);

const observed = new WeakMap();

const observe = async (browser, session) => {
  let sessions = observed.get(browser);
  if (!sessions) {
    sessions = new Set();
    observed.set(browser, sessions);
  }
  if (sessions.has(session)) return;
  sessions.add(session);
  await browser.request('Runtime.enable', {}, session).catch(() => {});
  await browser.request('Network.enable', {}, session).catch(() => {});
  await browser.request('Log.enable', {}, session).catch(() => {});
};

const tail = (text, count = 20) => {
  const lines = `${text}`.trim().split('\n');
  return lines.slice(-count).join('\n');
};

const fatalLine = (browser) => {
  const lines = browser.errors.concat(browser.logs, browser.network);
  return lines.find((line) => FATAL.test(line)) ?? '';
};

const snapshotOf = async (browser, session) => {
  const expression = `(async () => {
    const output = document.querySelector('#output');
    const text = output ? output.textContent.slice(-400) : '';
    const base = {
      href: location.href,
      state: document.readyState,
      defined: Boolean(customElements.get('xxii-app')),
      messages: Boolean(document.querySelector('#chat-messages')),
      controller: Boolean(navigator.serviceWorker?.controller),
      output: text,
    };
    if (!base.messages) return base;
    try {
      const loaded = await import('/domain.js');
      const { app } = loaded;
      return {
        ...base,
        connected: app.connected,
        api: Boolean(app.api),
        peer: app.mesh.peers.has(app.deviceId),
      };
    } catch (error) {
      return { ...base, importError: error.message };
    }
  })()`;
  return browser.evaluate(session, expression).catch((error) => error.message);
};

const pageFault = async (browser, session) => {
  const expression = `document.querySelector('#output')?.textContent ?? ''`;
  const text = await browser.evaluate(session, expression).catch(() => '');
  return FATAL.test(text) ? text : '';
};

const faultOf = async (browser, session, failure) => {
  const logged = fatalLine(browser);
  if (logged) return logged;
  if (FATAL.test(failure)) return failure;
  return pageFault(browser, session);
};

const diagnosis = async (browser, session, reason) => {
  const snapshot = await snapshotOf(browser, session);
  const output = typeof snapshot === 'object' ? snapshot.output : '';
  const logged = FATAL.test(output) ? output : '';
  const server = activeServer?.xxiiLog?.() ?? '';
  const chrome = browser.stderrText?.() ?? '';
  const requests = browser.network.slice(-5).join(' | ');
  const parts = [
    reason,
    logged && `Failure: ${tail(logged, 8)}`,
    `Page: ${JSON.stringify(snapshot)}`,
    requests && `Network: ${requests}`,
    server && `Server:\n${tail(server)}`,
    chrome && `Chrome:\n${tail(chrome, 12)}`,
  ];
  return parts.filter(Boolean).join('\n');
};

const bringToFront = async (browser, session, render) => {
  await browser.request('Page.bringToFront', {}, session);
  if (render) await run(browser, session, 'app.render(); return true;');
};

const front = (browser, session) => bringToFront(browser, session, true);

const waitUntil = async (browser, session, body, options = {}) => {
  const { timeoutMs = 30000, front = false, render = false } = options;
  const deadline = Date.now() + timeoutMs;
  let failure = '';
  await observe(browser, session);
  while (Date.now() < deadline) {
    if (front) await bringToFront(browser, session, render);
    let value;
    try {
      value = await run(browser, session, body);
      failure = value ? '' : `returned ${JSON.stringify(value)}`;
    } catch (error) {
      failure = error.message;
    }
    const fatal = await faultOf(browser, session, failure);
    if (fatal) throw new Error(await diagnosis(browser, session, fatal));
    if (value) return value;
    await delay(100);
  }
  const reason = `Browser condition timed out: ${failure}: ${body}`;
  throw new Error(await diagnosis(browser, session, reason));
};

const wait = (browser, session, body, timeoutMs = 30000) =>
  waitUntil(browser, session, body, { timeoutMs });

const waitFront = (browser, session, body, timeoutMs = 30000) =>
  waitUntil(browser, session, body, { timeoutMs, front: true, render: true });

const nickScript = (nick) =>
  `globalThis.__xxiiTestNick = ${JSON.stringify(nick)};`;

const STARTUP_FAILURE = `(async () => {
  const status = document.querySelector('[data-startup] [role="status"]');
  const text = status?.textContent ?? '';
  if (!text.startsWith('Could not start')) return '';
  const options = { type: 'module', updateViaCache: 'none' };
  const registered = await navigator.serviceWorker
    .register('/worker.js', options)
    .then(() => 'registered now', (error) => error.message);
  const linked = import('/worker.js').then(
    () => '',
    (error) => (error.name === 'SyntaxError' ? error.message : ''),
  );
  const late = new Promise((resolve) => setTimeout(resolve, 3000, ''));
  const linking = await Promise.race([linked, late]);
  return [text, registered, linking].filter(Boolean).join(' ');
})()`;

const startupLog = (browser, sessionId) => {
  const page = browser.startups.get(sessionId);
  const worker = browser.workerLogs.slice(-8);
  const lines = [
    page && `Console: ${page}`,
    worker.length > 0 && `Worker:\n${worker.join('\n')}`,
  ];
  return lines
    .filter(Boolean)
    .map((line) => `\n${line}`)
    .join('');
};

const untilLoaded = async (browser, sessionId) => {
  const deadline = Date.now() + 35000;
  const loaded = `document.readyState === 'complete' &&
    location.href !== 'about:blank' &&
    !document.querySelector('[data-startup], script[src="/bootstrap.js"]')`;
  let failure = '';
  while (Date.now() < deadline && !failure) {
    const ready = await browser.evaluate(sessionId, loaded).catch(() => '');
    if (ready) return;
    const failed = browser.evaluate(sessionId, STARTUP_FAILURE);
    failure = await failed.catch(() => '');
    if (!failure) await delay(50);
  }
  const reason = 'Page did not load';
  const told = failure ? `${reason}: ${failure}` : reason;
  const logged = startupLog(browser, sessionId);
  const detail = await diagnosis(browser, sessionId, `${told}${logged}`);
  throw new Error(detail);
};

const waitHref = async (browser, sessionId, part) => {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const href = await browser
      .evaluate(sessionId, 'location.href')
      .catch(() => '');
    if (typeof href === 'string' && href.includes(part)) return;
    await delay(50);
  }
  throw new Error(`Did not open ${part}`);
};

const ACCEPTED = `if (!canRequestAccess) return false;
  const { state } = await app.api.admission.state();
  return state === 'accepted' && app.connected === true;`;

const acceptPerson = (browser, sessionId) => wait(browser, sessionId, ACCEPTED);

const loadAs = async (browser, sessionId, nick, url = `${ORIGIN}/`) => {
  const source = nickScript(nick);
  const params = { source };
  const add = 'Page.addScriptToEvaluateOnNewDocument';
  await browser.request(add, params, sessionId);
  await browser.request('Page.navigate', { url }, sessionId);
  await waitHref(browser, sessionId, ORIGIN);
};

const openTab = async (browser, browserContextId, url = 'about:blank') => {
  const target = { url, browserContextId };
  const { targetId } = await browser.request('Target.createTarget', target);
  const attach = { targetId, flatten: true };
  const { sessionId } = await browser.request('Target.attachToTarget', attach);
  await browser.request('Runtime.enable', {}, sessionId);
  await browser.request('Page.enable', {}, sessionId);
  return { browserContextId, targetId, sessionId };
};

const openPage = async (browser) => {
  const { sessionId } = await openTab(browser);
  await browser.request('Page.navigate', { url: `${ORIGIN}/` }, sessionId);
  await waitHref(browser, sessionId, ORIGIN);
  await untilLoaded(browser, sessionId);
  await browser.request('Page.bringToFront', {}, sessionId);
  return sessionId;
};

const createContext = async (browser) => {
  const created = await browser.request('Target.createBrowserContext');
  return created.browserContextId;
};

const keep = (t, browser, person) => {
  const { browserContextId } = person;
  defer(t, () =>
    browser
      .request('Target.disposeBrowserContext', { browserContextId })
      .catch(() => undefined),
  );
  return person;
};

const newContext = async (t, browser) => {
  const browserContextId = await createContext(browser);
  keep(t, browser, { browserContextId });
  return browserContextId;
};

const openAt = async (browser, url, source = '') => {
  const page = await openTab(browser, await createContext(browser));
  const { sessionId } = page;
  if (source !== '') {
    await browser.request(
      'Page.addScriptToEvaluateOnNewDocument',
      { source },
      sessionId,
    );
  }
  await browser.request('Page.navigate', { url }, sessionId);
  const part = url.includes('call=') ? 'call=' : ORIGIN;
  await waitHref(browser, sessionId, part);
  await untilLoaded(browser, sessionId);
  return page;
};

const openSized = async (browser, browserContextId, viewport, nick) => {
  const { sessionId } = await openTab(browser, browserContextId);
  const request = (method, params) =>
    browser.request(method, params, sessionId);
  await request('Page.bringToFront', {});
  const metrics = { ...viewport, deviceScaleFactor: 1 };
  await request('Emulation.setDeviceMetricsOverride', metrics);
  const touch = { enabled: viewport.mobile };
  await request('Emulation.setTouchEmulationEnabled', touch);
  const source = nickScript(nick);
  await request('Page.addScriptToEvaluateOnNewDocument', { source });
  await request('Page.navigate', { url: `${ORIGIN}/` });
  await acceptPerson(browser, sessionId);
  await wait(browser, sessionId, READY_SW, 30000);
  return sessionId;
};

const openedIn = (chat) => `const chat = ${JSON.stringify(chat)};
  const isOpen = chat.startsWith('chat:open:');
  const canAsk = app.personal.mode() === 'replica' && !globalThis.__xxiiFollow;
  if (isOpen && canAsk && !app.groups.isFollowing(chat)) {
    const fields = { name: '', at: Date.now() };
    globalThis.__xxiiFollow = app.personal
      .act('subscriptions', { type: 'put', key: chat, fields })
      .catch(() => {})
      .finally(() => delete globalThis.__xxiiFollow);
  }
  if (!app.groups.isShown(chat)) return false;
  if (app.chat !== chat) app.selectChat(chat);
  return app.chat === chat && Boolean(app.windowOf(chat)?.loaded);`;

const openChat = (browser, sessionId, chat) =>
  wait(browser, sessionId, openedIn(chat), 30000);

const openAs = async (t, browser, nick) => {
  const source = nick ? nickScript(nick) : '';
  const page = await openAt(browser, `${ORIGIN}/`, source);
  keep(t, browser, page);
  await acceptPerson(browser, page.sessionId);
  await wait(browser, page.sessionId, READY, 30000);
  await openChat(browser, page.sessionId, (await generalOf()).scope);
  return page;
};

const openPerson = async (t, browser, nick) => {
  const { sessionId } = await openAs(t, browser, nick);
  return sessionId;
};

const coverTab = async (browser, { browserContextId }) => {
  const { sessionId } = await openTab(browser, browserContextId);
  await browser.request('Page.bringToFront', {}, sessionId);
};

const stopRecording = async (browser, session) => {
  await run(
    browser,
    session,
    `document.querySelector('.call-controls [data-action=record]')
      .click(); return true;`,
  );
  await waitUntil(
    browser,
    session,
    `const action = document.querySelector('xxii-confirm .confirm-action');
    if (!action) return false;
    action.click();
    return true;`,
    { timeoutMs: 20000, front: true },
  );
};

const gesture = async (browser, session, body) => {
  await browser.request('Page.bringToFront', {}, session);
  const params = {
    expression: script(body),
    userGesture: true,
    awaitPromise: true,
    returnByValue: true,
  };
  const result = await browser.request('Runtime.evaluate', params, session);
  const details = result.exceptionDetails;
  if (details) {
    const description = details.exception?.description;
    throw new Error(description ?? JSON.stringify(details));
  }
  return result.result.value;
};

const runAppOnce = (apiPort, icePort, dataPath, root, admins) =>
  new Promise((resolve) => {
    const env = {
      ...process.env,
      XXII_NODE_ADMINS: admins,
      MODE: 'test',
      XXII_BIND_HOST: '127.0.0.1',
      XXII_ICE_BIND_HOST: '',
      XXII_DATA: dataPath,
      XXII_PORT: `${apiPort}`,
      XXII_ICE_PORT: `${icePort}`,
    };
    const stdio = ['ignore', 'pipe', 'pipe'];
    const options = { cwd: root, env, stdio };
    const child = spawn(process.execPath, ['server.js'], options);
    let output = '';
    let isLate = false;
    const collect = (chunk) => {
      output += chunk.toString();
    };
    const stop = () => {
      isLate = true;
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), APP_KILL_MS).unref();
    };
    const timer = setTimeout(stop, APP_FILE_MS);
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.once('exit', (code) => {
      clearTimeout(timer);
      const status = code === null || isLate ? 1 : code;
      resolve({ code: status, output, isLate });
    });
  });

const ROOT_FILES = ['server.js', 'release-assets.js', 'package.json'];

const appRoot = async (names) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'xxii-app-root-'));
  const application = path.join(ROOT, 'application');
  const settings = path.join(application, 'config');
  const wanted = new Set(names.map((name) => `${name}.test.js`));
  const found = new Set();
  const filter = (file) => {
    if (file === path.join(application, 'data')) return false;
    const name = path.basename(file);
    const isSetting = path.dirname(file) === settings;
    if (!name.endsWith('.test.js') || isSetting) return true;
    if (wanted.has(name)) found.add(name);
    return wanted.has(name);
  };
  for (const name of ROOT_FILES) {
    await fs.copyFile(path.join(ROOT, name), path.join(root, name));
  }
  const target = path.join(root, 'application');
  await fs.cp(application, target, { recursive: true, filter });
  for (const name of ['node_modules', 'test']) {
    await fs.symlink(path.join(ROOT, name), path.join(root, name));
  }
  const missing = [...wanted].filter((name) => !found.has(name));
  if (missing.length > 0) {
    await fs.rm(root, { recursive: true, force: true });
    throw new Error(`No such application tests: ${missing.join(', ')}`);
  }
  return root;
};

// Every file runs in an application process of its own
const runAppFile = async (name, admins, taken) => {
  const started = Date.now();
  let result = { code: 1, output: '', isLate: false };
  let root = '';
  try {
    root = await appRoot([name]);
    for (let attempt = 0; attempt < APP_ATTEMPTS; attempt++) {
      const ports = await reservePair([...taken]);
      for (const port of ports) taken.add(port);
      const prefix = path.join(os.tmpdir(), 'xxii-app-test-');
      const dataPath = await fs.mkdtemp(prefix);
      try {
        result = await runAppOnce(ports[0], ports[1], dataPath, root, admins);
      } finally {
        for (const port of ports) taken.delete(port);
        await fs.rm(dataPath, { recursive: true, force: true, maxRetries: 5 });
      }
      const failed = result.code !== 0;
      const busy = failed && result.output.includes('EADDRINUSE');
      if (!busy) break;
    }
  } catch (error) {
    result = { code: 1, output: `${error.stack}\n`, isLate: false };
  } finally {
    if (root !== '') await fs.rm(root, { recursive: true, force: true });
  }
  return { name, ...result, ms: Date.now() - started };
};

const appNames = async () => {
  const application = path.join(ROOT, 'application');
  const files = await fs.readdir(application, { recursive: true });
  const names = [];
  for (const file of files) {
    const top = file.split(path.sep)[0];
    const isApplication = top !== 'config' && top !== 'data';
    if (file.endsWith('.test.js') && isApplication) {
      names.push(path.basename(file, '.test.js'));
    }
  }
  return names.toSorted();
};

const runAppTests = async () => {
  const began = Date.now();
  const start = process.argv.indexOf(APP_FLAG) + 1;
  const chosen = process.argv.slice(start);
  const names = chosen.length > 0 ? chosen : await appNames();
  const admins = (await nodeAdmin()).userId;
  const taken = new Set();
  const results = [];
  let next = 0;
  const work = async () => {
    while (next < names.length) {
      const result = await runAppFile(names[next++], admins, taken);
      const state = result.isLate ? 'stopped late' : `exit ${result.code}`;
      const header = `\n=== ${result.name}\n`;
      const footer = `=== ${result.name}: ${state} in ${result.ms} ms\n`;
      process.stdout.write(header + result.output + footer);
      results.push(result);
    }
  };
  const count = Math.min(APP_PARALLEL, names.length);
  await Promise.all(Array.from({ length: count }, work));
  const failed = results.filter((result) => result.code !== 0);
  const passed = results.length - failed.length;
  const seconds = ((Date.now() - began) / 1000).toFixed(1);
  const summary = `${passed} passed, ${failed.length} failed in ${seconds} s`;
  process.stdout.write(`\nApplication tests: ${summary}\n`);
  if (failed.length > 0) {
    const list = failed.map((result) => result.name).join(', ');
    process.stdout.write(`Failed: ${list}\n`);
  }
  process.exitCode = failed.length > 0 ? 1 : 0;
};

const readReserved = () => {
  const args = [__filename, RESERVE_FLAG];
  const stdio = ['ignore', 'pipe', 'pipe'];
  const options = { encoding: 'utf8', stdio };
  const result = spawnSync(process.execPath, args, options);
  if (result.status !== 0) {
    const detail = `${result.stderr || result.stdout}`.trim();
    throw new Error(detail || 'No free port');
  }
  const lines = result.stdout.trim().split('\n');
  return [Number(lines[0]), Number(lines[1])];
};

const reserveOwned = () => {
  acquireLock();
  try {
    for (let attempt = 0; attempt < 8; attempt++) {
      const ports = readReserved();
      if (rememberPorts(ports)) return ports;
    }
    throw new Error('No free port');
  } finally {
    releaseLock();
  }
};

if (process.argv.includes(SERVE_FLAG)) {
  process.once('disconnect', () => process.kill(process.pid, 'SIGTERM'));
  require(path.join(process.cwd(), 'server.js'));
} else if (process.argv.includes(RESERVE_FLAG)) {
  const excluded = liveEntries().flatMap((entry) => entry.ports);
  reservePair(excluded)
    .then((ports) => {
      process.stdout.write(`${ports[0]}\n${ports[1]}\n`);
    })
    .catch((error) => {
      process.stderr.write(`${error.stack}\n`);
      process.exitCode = 1;
    });
} else if (process.argv.includes(APP_FLAG)) {
  runAppTests().catch((error) => {
    process.stderr.write(`${error.stack}\n`);
    process.exitCode = 1;
  });
} else {
  const reserved = reserveOwned();
  apiPort = reserved[0];
  icePort = reserved[1];
  ORIGIN = `http://127.0.0.1:${apiPort}`;
  process.on('exit', () => {
    try {
      releaseClaim();
    } catch {
      return undefined;
    }
  });
}

const mockRelease = async (browser, worker, version, change = null) => {
  const root = path.join(ROOT, 'application/static');
  const read = (file) => fs.readFile(path.join(root, file), 'utf8');
  const { assets } = JSON.parse(await read(RELEASE_URL.slice(1)));
  const manifest = JSON.parse(await read('manifest.json'));
  const updates = new Map([
    [
      '/manifest.json',
      ['application/json', JSON.stringify({ ...manifest, version })],
    ],
    [
      '/domain.js',
      [
        'application/javascript',
        `${await read('domain.js')}\nglobalThis.__xxiiRelease = '${version}';`,
      ],
    ],
    [
      '/default.css',
      [
        'text/css',
        `${await read('default.css')}\n:root { --test-release: '${version}'; }`,
      ],
    ],
    [
      '/chat-shell.html',
      [
        'text/html',
        (await read('chat-shell.html')).replace(
          '<head>',
          `<head><meta name="test-release" content="${version}">`,
        ),
      ],
    ],
  ]);
  for (const [url, [, source]] of updates) {
    const hash = createHash('sha256').update(source).digest('base64');
    assets[url] = `sha256-${hash}`;
  }
  const id = createHash('sha256').update(JSON.stringify(assets)).digest('hex');
  updates.set(RELEASE_URL, [
    'application/json',
    JSON.stringify({ id, assets }),
  ]);
  browser.on('Fetch.requestPaused', async ({ requestId, request }, session) => {
    if (session !== worker) return;
    const url = new URL(request.url).pathname;
    const [mime, source] = updates.get(url);
    const text = change ? await change(url, source) : source;
    const body = Buffer.from(text).toString('base64');
    const responseHeaders = [{ name: 'Content-Type', value: mime }];
    const params = { requestId, responseCode: 200, body, responseHeaders };
    await browser
      .request('Fetch.fulfillRequest', params, worker)
      .catch(() => {});
  });
  const patterns = [...updates.keys()].map((url) => ({
    urlPattern: ORIGIN + url,
  }));
  await browser.request('Fetch.enable', { patterns }, worker);
  return id;
};

const establishDirect = async (browser, left, right) => {
  const user = (tab) => run(browser, tab, 'return app.userId;');
  const [from, to] = await Promise.all([user(left), user(right)]);
  const conversation = [from, to].sort().join('_');
  await run(browser, left, `return app.api.direct.request({ peer: "${to}" });`);
  await wait(
    browser,
    right,
    `const list = await app.api.direct.list();
    return list.some((item) => item.conversation === "${conversation}" &&
      item.state === 'incoming' && !item.blocked);`,
    45000,
  );
  await run(
    browser,
    right,
    `return app.api.direct.accept({ peer: "${from}" });`,
  );
  for (const tab of [left, right]) {
    await wait(
      browser,
      tab,
      `const list = await app.api.direct.list();
      return list.some((item) => item.conversation === "${conversation}" &&
        item.state === 'open' && item.sent);`,
      45000,
    );
  }
  return conversation;
};

const CAPTURED = `const media = app.callStage.media;
  if (media.screenPending) return false;
  if (!media.screenTrack) throw new Error(media.message || 'no screen');
  return media.screenTrack.readyState === 'live';`;

const tileFor = (endpoint, slot = 'camera') => {
  const id = JSON.stringify(endpoint);
  return `const tile = [...document.querySelectorAll('.call-tile')].find(
    (item) => item.dataset.endpoint === ${id} &&
      item.dataset.slot === '${slot}');
    if (!tile) throw new Error('Missing tile');`;
};

const audioLevel = (endpoint, limitMs, rising) => {
  const remote = JSON.stringify(endpoint);
  const goal = rising ? 'level > 0' : 'level === 0';
  return `const remote = ${remote};
    const deadline = performance.now() + ${limitMs};
    let level = -1;
    while (performance.now() < deadline) {
      const session = app.callSession;
      const receiver = session ? session.receiver(remote, 'mic') : null;
      const sources = receiver ? receiver.getSynchronizationSources() : [];
      const source = sources.length > 0 ? sources[0] : null;
      level = source ? source.audioLevel : -1;
      if (${goal}) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('level ' + level);`;
};

module.exports = {
  establishDirect,
  ORIGIN,
  MEDIA_FLAGS,
  CALL_FLAGS,
  READY,
  READY_SW,
  JOIN,
  JOINED,
  mediaFlow,
  CAPTURED,
  tileFor,
  audioLevel,
  script,
  stopServer,
  defer,
  temporary,
  reservePort,
  startCallServer,
  nodeAdmin,
  connectAs,
  closeDesk,
  general: async () => (await generalOf()).scope,
  openChat,
  acceptAccount,
  acceptPerson,
  launch,
  run,
  wait,
  nickScript,
  loadAs,
  untilLoaded,
  waitHref,
  openTab,
  openPage,
  newContext,
  openAt,
  openSized,
  openAs,
  openPerson,
  coverTab,
  stopRecording,
  keep,
  front,
  waitFront,
  waitUntil,
  gesture,
  mockRelease,
  RELEASE_CACHE,
  RELEASE_URL,
};
