import {
  SESSION_TYPE,
  SESSION_CHANNEL,
  ACTIVITY_MS,
  LOCK_DEFAULTS,
  skewOf,
  sessionProblem,
  deadlineOf,
  deriveUnlockKey,
  newDerivation,
  isCurrentDerivation,
  sessionError,
} from './session-rules.js';
import { WORKER_CONTRACT } from './release-contract.js';
import { t } from './locale.js';

const REQUEST_MS = 120 * 1000;
const QUICK_MS = 30 * 1000;
const ACCEPT_MS = 10 * 1000;
const RETRY_MS = 1000;
const QUICK = ['status', 'join', 'resume', 'lock'];
const ACTIVITY = ['pointerdown', 'keydown', 'wheel', 'touchstart'];
const WINDOW_CHECKS = ['pageshow', 'focus', 'online'];
const DOCUMENT_CHECKS = ['visibilitychange', 'resume'];
const RELOAD_CODES = ['session/other', 'session/expired', 'session/wrong'];

const isPlaying = (doc) => {
  if (doc.visibilityState !== 'visible') return false;
  const media = doc.querySelectorAll('video, audio');
  return Array.from(media).some((item) => !item.paused && !item.ended);
};

const cover = (doc) => {
  const { body } = doc;
  body.dataset.locked = '';
  const shown = body.querySelector(':scope > .lock-screen');
  const screen = shown ?? doc.createElement('main');
  screen.className = 'lock-screen';
  if (!shown) screen.textContent = t('lock.state');
  body.replaceChildren(screen);
};

const SESSION_TEXTS = {
  ELOCKED: 'error.session.locked',
  'session/worker': 'error.session.worker',
  'session/expired': 'error.session.expired',
  'session/unprotected': 'error.session.unprotected',
  'session/unsupported': 'error.session.unsupported',
};

const sessionText = ({ code, message }) => {
  const key = SESSION_TEXTS[code];
  return key ? t(key) : message;
};

const isLocking = (doc = globalThis.document) =>
  doc?.body?.dataset.locked !== undefined;

const request = (worker, op, fields = {}) =>
  new Promise((resolve, reject) => {
    if (!worker) {
      reject(sessionError('session/worker', 'No service worker'));
      return;
    }
    const { port1, port2 } = new MessageChannel();
    let timer = 0;
    const finish = () => {
      clearTimeout(timer);
      port1.close();
    };
    const fail = (error) => {
      finish();
      reject(error);
    };
    const incompatible = (fields) =>
      fail(
        sessionError(
          'session/incompatible',
          t('error.session.incompatible'),
          fields,
        ),
      );
    const busy = () =>
      fail(sessionError('session/timeout', t('error.session.busy')));
    timer = setTimeout(() => incompatible({ silent: true }), ACCEPT_MS);
    port1.onmessage = ({ data }) => {
      if (data && Object.hasOwn(data, 'contract')) {
        if (data.contract !== WORKER_CONTRACT) return void incompatible();
        clearTimeout(timer);
        timer = setTimeout(busy, QUICK.includes(op) ? QUICK_MS : REQUEST_MS);
        return;
      }
      finish();
      const { error, result } = data ?? {};
      if (!error) return void resolve(result);
      const { code, message, retryAt } = error;
      reject(sessionError(code, message, { retryAt }));
    };
    worker.postMessage({ type: SESSION_TYPE, op, ...fields }, [port2]);
  });

class SessionClient extends EventTarget {
  #win;
  #worker;
  #channel;
  #session = null;
  #policy = { ...LOCK_DEFAULTS };
  #state = 'unknown';
  #timer = 0;
  #pulse = 0;
  #retry = 0;
  #sentAt = 0;
  #ending = false;
  #busy = [];

  constructor({ win = globalThis.window, worker, channel = null }) {
    super();
    this.#win = win;
    this.#worker = worker;
    this.#channel = channel ?? new BroadcastChannel(SESSION_CHANNEL);
    this.#channel.addEventListener('message', ({ data }) => {
      this.#onChannel(data).catch((error) => this.#report(error));
    });
    win.navigator.serviceWorker?.addEventListener('message', (event) => {
      if (event.data?.type !== SESSION_TYPE) return;
      if (event.data.op !== 'need-resume') return;
      this.#resume().catch((error) => this.#report(error));
    });
  }

  get state() {
    return this.#state;
  }

  get policy() {
    return { ...this.#policy };
  }

  get isProtected() {
    return this.#state === 'locked' || this.#state === 'unlocked';
  }

  #call(op, fields) {
    return request(this.#worker(), op, fields);
  }

  #report(error) {
    this.dispatchEvent(new CustomEvent('error', { detail: error }));
  }

  status() {
    return this.#call('status');
  }

  async #opening(retried = false) {
    try {
      return await this.status();
    } catch (error) {
      const silent = error.code === 'session/incompatible' && error.silent;
      if (silent && !retried) return this.#opening(true);
      if (error.code !== 'session/unsupported') throw error;
      return { state: 'unprotected' };
    }
  }

  async open() {
    const status = await this.#opening();
    if (status.policy) this.setPolicy(status.policy);
    if (status.state === 'unprotected') {
      this.#state = 'unprotected';
      return true;
    }
    if (status.state === 'unlocked') {
      try {
        return await this.join();
      } catch (error) {
        if (error.code !== 'ELOCKED') throw error;
      }
    }
    this.#state = 'locked';
    return false;
  }

  async join() {
    if (this.#ending) return false;
    const { state, session } = await this.#call('join');
    if (this.#ending) return false;
    if (state === 'unprotected') {
      this.#drop('unprotected');
      return true;
    }
    this.#hold(session);
    return true;
  }

  async unlock(password) {
    const status = await this.status();
    if (status.state === 'unprotected') return this.open();
    const key = await deriveUnlockKey(password, status.derivation);
    const session = await this.#call('unlock', { key });
    this.#hold(session);
    if (!isCurrentDerivation(status.derivation)) {
      await this.#protect(password, key).catch((error) => this.#report(error));
    }
    return true;
  }

  async #protect(password, current) {
    const derivation = newDerivation();
    const key = await deriveUnlockKey(password, derivation);
    const result = await this.#call('protect', { key, current, derivation });
    this.#hold(result.session);
  }

  enable(password) {
    return this.#protect(password);
  }

  async #currentKey(password) {
    const { derivation } = await this.status();
    return deriveUnlockKey(password, derivation);
  }

  async verify(password) {
    const key = await this.#currentKey(password);
    const { valid } = await this.#call('verify', { key });
    return valid;
  }

  async change(currentPassword, password) {
    const current = await this.#currentKey(currentPassword);
    await this.#protect(password, current);
  }

  async disable(currentPassword) {
    const current = await this.#currentKey(currentPassword);
    await this.#call('protect', { key: null, current });
    this.#drop('unprotected');
  }

  lock(reason = 'request') {
    const id = this.#session?.id ?? '';
    this.#channel.postMessage({ op: 'lock', id, reason });
    this.#call('lock', { reason }).catch(() => {});
    this.#end();
  }

  keepAlive(isBusy) {
    this.#busy.push(isBusy);
  }

  activity() {
    const session = this.#session;
    if (!session || this.#ending) return;
    if (!this.check()) return;
    const at = this.#win.Date.now();
    session.lastActivity = Math.max(session.lastActivity, at);
    this.#arm();
    if (at - this.#sentAt < ACTIVITY_MS) return;
    this.#sentAt = at;
    this.#channel.postMessage({ op: 'activity', id: session.id, at });
  }

  check() {
    const session = this.#session;
    if (!session) return this.#state !== 'unlocked';
    const now = this.#win.Date.now();
    const skew = skewOf(this.#win);
    const problem = sessionProblem(session, this.#policy, { now, skew });
    if (problem === '') {
      session.skew0 = skew;
      return true;
    }
    this.lock(problem);
    return false;
  }

  setPolicy(policy) {
    this.#policy = { ...policy };
    if (this.#session) this.#arm();
  }

  #hold(session) {
    if (this.#ending) return;
    const first = this.#session === null;
    const { id, key, unlockedAt, lastActivity } = session;
    if (session.policy) this.#policy = { ...session.policy };
    const skew0 = skewOf(this.#win);
    this.#session = { id, key, unlockedAt, lastActivity, skew0 };
    this.#state = 'unlocked';
    this.#arm();
    if (first) this.#watch();
    this.dispatchEvent(new Event('unlocked'));
  }

  #drop(state) {
    this.#session = null;
    this.#state = state;
    clearTimeout(this.#timer);
    clearTimeout(this.#retry);
    clearInterval(this.#pulse);
    this.dispatchEvent(new Event(state));
  }

  #end() {
    const first = !this.#ending;
    this.#ending = true;
    this.#session = null;
    this.#state = 'locked';
    clearTimeout(this.#timer);
    clearTimeout(this.#retry);
    clearInterval(this.#pulse);
    cover(this.#win.document);
    if (first) this.dispatchEvent(new Event('locked'));
    this.#win.location.reload();
  }

  #arm() {
    clearTimeout(this.#timer);
    const session = this.#session;
    if (!session) return;
    const deadline = deadlineOf(session, this.#policy);
    if (deadline === Infinity) return;
    const delay = Math.max(0, deadline - this.#win.Date.now());
    this.#timer = setTimeout(() => this.check(), Math.min(delay, 2 ** 31 - 1));
  }

  #watch() {
    const win = this.#win;
    const doc = win.document;
    const onActivity = () => {
      if (doc.visibilityState === 'visible') this.activity();
    };
    const onCheck = () => this.check();
    for (const name of ACTIVITY) {
      win.addEventListener(name, onActivity, { capture: true, passive: true });
    }
    for (const name of WINDOW_CHECKS) win.addEventListener(name, onCheck);
    for (const name of DOCUMENT_CHECKS) doc.addEventListener(name, onCheck);
    this.#pulse = setInterval(() => {
      const busy = isPlaying(doc) || this.#busy.some((isBusy) => isBusy());
      if (busy) this.activity();
    }, ACTIVITY_MS);
  }

  async #resume() {
    const session = this.#session;
    if (this.#ending || !session || !this.check()) return;
    const { key, id, unlockedAt, lastActivity } = session;
    try {
      const fields = { key, id, unlockedAt, lastActivity };
      this.#hold(await this.#call('resume', fields));
    } catch (error) {
      if (RELOAD_CODES.includes(error.code)) this.#end();
      else if (error.code === 'session/wait') this.#resumeAt(error.retryAt);
      else throw error;
    }
  }

  #resumeAt(retryAt) {
    clearTimeout(this.#retry);
    const at = Number.isSafeInteger(retryAt) ? retryAt : 0;
    const delay = Math.max(at - this.#win.Date.now(), RETRY_MS);
    this.#retry = setTimeout(
      () => {
        this.#resume().catch((error) => this.#report(error));
      },
      Math.min(delay, 2 ** 31 - 1),
    );
  }

  async #onChannel(data) {
    const session = this.#session;
    if (this.#ending) return;
    if (data?.op === 'unlocked') {
      if (this.#state === 'locked') await this.join().catch(() => false);
      return;
    }
    if (!session || data?.id !== session.id) return;
    if (data.op === 'activity' && Number.isSafeInteger(data.at)) {
      session.lastActivity = Math.max(session.lastActivity, data.at);
      this.#arm();
    } else if (data.op === 'lock') {
      this.#end();
    } else if (data.op === 'rekeyed') {
      await this.join().catch(() => this.#end());
    }
  }
}

const createSessionClient = (options) => new SessionClient(options);

export { createSessionClient, isLocking, sessionText };
