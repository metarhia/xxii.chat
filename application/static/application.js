import { Emitter } from './metautil.js';
import { bindRecordingStore } from './recording-client.js';
import { bindStudioStore } from './studio-storage.js';
import { bindLocalPreferences } from './preferences.js';
import { bindConflicts } from './conflict-center.js';
import { Metacom } from './metacom.js';
import { protectionBoard } from './protection-board.js';
import { createIdentityClient } from './identity-client.js';
import { takePairFragment } from './pairing-link.js';
import { takeContactFragment } from './contact-invitation.js';
import { startStorageIo } from './storage-owner.js';
import { createSessionClient } from './session-client.js';
import { openSession } from './lock-screen.js';
import { PROTOCOL_VERSION } from './protocol.js';
import {
  UPDATE_CHANNEL,
  VERSION_URL,
  WORKER_CONTRACT,
} from './release-contract.js';

const CHECK_MS = 30 * 60 * 1000;
const MIN_CHECK_MS = 60 * 1000;
const IDLE_MS = 60 * 1000;
const IDLE_CHECK_MS = 10 * 1000;
const PROTECTED_CALL_MS = 120 * 1000;
const STORAGE_START_MS = 30 * 1000;
const ACTIVITY = ['pointerdown', 'keydown', 'wheel'];
const RESTART_KEY = 'xxii:restart-attempt';
const STORAGE_UNSUPPORTED = [
  'Local storage was created by an earlier version;',
  'clear site data to continue',
].join(' ');

const CONFIG_DEFAULTS = {
  notificationTimeout: 3000,
  serviceWorker: '/worker.js',
  units: [],
  development: { origins: [] },
};

const versionMeta = () => document.querySelector('meta[name="xxii-version"]');

const readVersion = async () => {
  const loaded = versionMeta()?.content;
  if (loaded) return decodeURIComponent(loaded);
  const response = await fetch(VERSION_URL);
  const { version = '' } = await response.json();
  return version;
};

const openStorage = async (metacom) => {
  const first = Promise.withResolvers();
  const ready = () => first.resolve(true);
  metacom.on('open', ready);
  const timer = setTimeout(() => first.resolve(false), STORAGE_START_MS);
  try {
    await metacom.open().then(ready, () => {});
    const connected = await first.promise;
    if (connected || metacom.active) return;
    metacom.close();
    throw new Error('Local storage could not start.');
  } finally {
    clearTimeout(timer);
    metacom.off('open', ready);
  }
};

const listenStorage = (metacom, unsupported) => {
  const unit = metacom.api.storage ?? new Emitter();
  unit.on('unsupported', unsupported);
  metacom.api.storage = unit;
};

const negotiate = async (metacom, recovered) => {
  const { features } = metacom.api.cache;
  if (typeof features !== 'function') {
    throw new Error('Incompatible service worker.');
  }
  const offered = await features();
  if (
    offered?.contract !== WORKER_CONTRACT ||
    offered.protocol !== PROTOCOL_VERSION
  ) {
    throw new Error('Incompatible identity protocol.');
  }
  await metacom.load(
    'identity',
    'link',
    'personal',
    'peerchat',
    'peerfiles',
    'peertransfer',
    'direct',
    'devices',
    'accounts',
    'protectedfiles',
    'recordingstore',
    'studiostore',
    'uplink',
    'localprefs',
    'conflicts',
  );
  await bindLocalPreferences(metacom);
  bindRecordingStore(metacom);
  bindStudioStore(metacom);
  bindConflicts(metacom, { onRecovered: recovered });
  return createIdentityClient({ api: metacom.api.identity });
};

class Application extends Emitter {
  #versionLoaded = null;
  #hasActivity = false;
  #release = versionMeta()?.dataset.release ?? '';
  #nextRelease = '';

  constructor(config = {}) {
    super();
    this.config = { ...CONFIG_DEFAULTS, ...config };
    this.protection = protectionBoard;
    protectionBoard.configure(this.config.development);
    protectionBoard.on('change', (summary) => this.emit('protection', summary));
    this.metacom = null;
    this.api = null;
    this.identity = null;
    this.session = null;
    this.pairText = takePairFragment();
    this.contactText = takeContactFragment();
    this.prompt = null;
    this.serviceWorker = this.config.serviceWorker;
    this.logger = this.config.logger;
    this.online = navigator.onLine;
    this.connected = false;
    this.version = '';
    this.nextVersion = '';
    this.checkedAt = 0;
    this.activeAt = Date.now();
    this.isRestarting = false;
    this.storageError = '';
    this.#init();
  }

  #init() {
    this.getElements();
    this.#setupServiceWorker().catch((error) => {
      const text = `Service worker setup failed: ${error.message}`;
      console.error(text);
      if (this.logger) this.logger.log(text);
    });
    this.#setupUpdates();
    this.#setupNetworkStatus();
    this.#setupInstallPrompt();
    this.setupEvents();
    this.updateInterface();
  }

  async #setupServiceWorker() {
    const { serviceWorker } = navigator;
    const options = { type: 'module', updateViaCache: 'none' };
    const registration = await serviceWorker.getRegistration();
    if (!registration?.active) {
      await serviceWorker.register(this.serviceWorker, options);
    } else if (new URL(registration.active.scriptURL).search) {
      serviceWorker.register(this.serviceWorker, options).catch((error) => {
        this.logger.log('Service worker update:', error.message);
      });
    }
    const { active } = await serviceWorker.ready;
    const session = createSessionClient({
      worker: () => serviceWorker.controller ?? active,
    });
    session.addEventListener('error', ({ detail }) => {
      this.logger?.log('Session:', detail.message);
    });
    this.session = session;
    await openSession(document, session);
    this.#startStorageIo();
    const worker = serviceWorker.controller ?? active;
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${protocol}//${location.host}`;
    const metacom = Metacom.create(url, {
      worker,
      callTimeout: PROTECTED_CALL_MS,
    });
    const status = ({ connected }) => {
      this.connected = connected;
      this.emit('status', { connected });
    };
    const retry = () => {
      const uplink = this.api?.uplink;
      if (typeof uplink?.retry !== 'function') return;
      uplink
        .retry()
        .catch((error) => this.logger?.log('Retry:', error.message));
    };
    const node = { kind: 'node', proxied: true, retry };
    protectionBoard.watch('node', metacom, node);
    metacom.on('status', status);
    metacom.on('close', () => status({ connected: false }));
    metacom.on('error', (error) => {
      this.logger.log('Metacom error:', error.message);
    });
    listenStorage(metacom, () => this.storageUnsupported());
    await openStorage(metacom);
    await metacom.load('cache');
    const current = metacom.api.cache?.current;
    if (typeof current !== 'function') {
      throw new Error('Incompatible service worker.');
    }
    const release = await current();
    if (release?.contract !== WORKER_CONTRACT) {
      throw new Error('Incompatible service worker.');
    }
    this.identity = await negotiate(metacom, (count) => {
      this.conflictsRecovered?.(count);
    });
    this.metacom = metacom;
    this.api = metacom.api;
    this.#followNode(metacom);
    this.emit('ready');
    this.#syncIdentity();
    this.#loadRemote(metacom);
  }

  #followNode(metacom) {
    const { uplink } = metacom.api;
    const pin = (state) => protectionBoard.pin('node', state?.pinned ?? '');
    const read = () => {
      uplink.state().then(pin, (error) => {
        this.logger?.log('Node state:', error.message);
      });
    };
    uplink.on('changed', pin);
    metacom.on('status', ({ connected }) => {
      if (connected) read();
    });
    read();
  }

  #startStorageIo() {
    try {
      startStorageIo();
    } catch (error) {
      this.logger.log('Storage I/O worker:', error.message);
    }
  }

  #loadRemote(metacom) {
    const { units } = this.config;
    if (units.length === 0) return;
    const load = () => {
      metacom
        .load(...units)
        .then(() => this.emit('remote'))
        .catch((error) => this.logger.log('Node interface:', error.message));
    };
    metacom.on('status', ({ connected }) => {
      if (connected) load();
    });
    load();
  }

  storageUnsupported() {
    if (this.storageError === STORAGE_UNSUPPORTED) return;
    this.storageError = STORAGE_UNSUPPORTED;
    this.logger?.log(STORAGE_UNSUPPORTED);
    this.emit('storage', {
      state: 'unsupported',
      message: STORAGE_UNSUPPORTED,
    });
  }

  takePairText() {
    const text = this.pairText;
    this.pairText = '';
    return text;
  }

  #syncIdentity() {
    this.identity
      .sync()
      .catch((error) => this.logger.log('Identity:', error.message));
  }

  #setupUpdates() {
    sessionStorage.removeItem('xxii:starting');
    this.#versionLoaded = readVersion()
      .then((version) => {
        this.version = version;
        this.emit('version', { version, next: this.nextVersion });
      })
      .catch((error) => this.logger.log('Version unknown:', error.message));
    const channel = new BroadcastChannel(UPDATE_CHANNEL);
    channel.addEventListener('message', async ({ data }) => {
      await this.#versionLoaded;
      this.#prepareUpdate(data);
    });
    const touch = () => {
      this.activeAt = Date.now();
      this.#hasActivity = true;
    };
    for (const type of ACTIVITY) {
      window.addEventListener(type, touch, { capture: true, passive: true });
    }
    const check = (isStarting = false) => {
      this.checkUpdate(isStarting, isStarting).catch((error) => {
        this.logger.log('Update check failed:', error.message);
      });
    };
    this.on('ready', () => check(true));
    this.on('status', ({ connected }) => {
      if (connected && this.api) check();
    });
    window.addEventListener('online', () => check());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.#applyUpdate();
      else check();
    });
    setInterval(check, CHECK_MS);
    setInterval(() => this.#applyUpdate(), IDLE_CHECK_MS);
  }

  async checkUpdate(isForced = false, isStarting = false) {
    if (!this.api) throw new Error('Service worker is not connected');
    const isRecent = Date.now() - this.checkedAt < MIN_CHECK_MS;
    if (isRecent && !isForced) return this.nextVersion;
    this.checkedAt = Date.now();
    const release = await this.api.cache.check();
    if (release?.contract !== WORKER_CONTRACT) {
      throw new Error('Incompatible service worker.');
    }
    await this.#versionLoaded;
    this.#prepareUpdate(release, isStarting);
    return this.nextVersion;
  }

  #prepareUpdate({ id, version }, isStarting = false) {
    if (!this.version) return;
    const next = id === this.#release ? '' : id;
    if (next !== this.#nextRelease) {
      this.#nextRelease = next;
      this.nextVersion = next ? version : '';
      this.emit('version', { version: this.version, next: this.nextVersion });
      if (next) this.logger.log(`Version ${version} is ready`);
    }
    this.#applyUpdate(isStarting && !this.#hasActivity);
  }

  #applyUpdate(isStarting = false) {
    if (!this.nextVersion) return;
    const isIdle = Date.now() - this.activeAt > IDLE_MS;
    if (isStarting || !this.#hasActivity || document.hidden || isIdle) {
      this.restart(true).catch((error) => {
        this.logger.log('Update could not be applied:', error.message);
      });
    }
  }

  canRestart() {
    return !this.isRestarting;
  }

  #canApplyAutomatically() {
    const attempt = `${RESTART_KEY}:${this.#nextRelease}`;
    const isFresh = !sessionStorage.getItem(attempt);
    return isFresh && this.canRestart();
  }

  async #readyRelease(automatic) {
    const release = await this.api?.cache.current();
    if (release?.id === this.#nextRelease) return release;
    if (automatic) return null;
    const checked = await this.api?.cache.check();
    const isReady = checked?.id && checked.id !== this.#release;
    if (!isReady) return null;
    return checked;
  }

  async restart(automatic = false) {
    if (!this.#nextRelease || this.isRestarting) return false;
    if (automatic && !this.#canApplyAutomatically()) return false;
    const activeAt = this.activeAt;
    const release = await this.#readyRelease(automatic);
    const interrupted = automatic && activeAt !== this.activeAt;
    const denied = automatic && !this.#canApplyAutomatically();
    if (!release || interrupted || denied) return false;
    const attempt = `${RESTART_KEY}:${release.id}`;
    sessionStorage.setItem(attempt, '1');
    this.isRestarting = true;
    this.logger.log(`Restarting with version ${release.version}`);
    location.reload();
    return true;
  }

  #setupNetworkStatus() {
    window.addEventListener('online', () => {
      this.online = true;
      this.emit('network', { online: true });
      this.logger.log('Network: Online');
    });

    window.addEventListener('offline', () => {
      this.online = false;
      this.emit('network', { online: false });
      this.logger.log('Network: Offline');
    });
  }

  #setupInstallPrompt() {
    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      this.prompt = event;
      this.emit('install', { prompt: event });
      this.logger.log('Install prompt available');
    });

    window.addEventListener('appinstalled', () => {
      this.emit('installed');
      this.logger.log('App installed successfully');
    });
  }

  async install() {
    if (!this.prompt) {
      this.logger.log('Install prompt not available');
      return;
    }
    this.prompt.prompt();
    const { outcome } = await this.prompt.userChoice;
    const message = outcome === 'accepted' ? 'accepted' : 'dismissed';
    this.logger.log(`Install prompt ${message}`);
    this.prompt = null;
    this.emit('installed', { accepted: outcome === 'accepted' });
  }
}

export { STORAGE_UNSUPPORTED, Application, listenStorage };
