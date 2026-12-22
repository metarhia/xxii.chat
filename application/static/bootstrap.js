const BOOT_KEY = 'xxii:starting';
const FAILED = 'XXII Chat could not start';

const failedError = (code, message) => {
  const error = new Error(message);
  error.code = code;
  return error;
};

const waitForActivation = (service, registration, signal) => {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    let worker;
    const finish = (error) => {
      listeners.abort();
      if (error) reject(error);
      else resolve();
    };
    const check = () => {
      const { active, waiting, installing } = registration;
      if (service.controller || active?.state === 'activated') {
        finish();
        return;
      }
      const next = active ?? waiting ?? installing;
      if (next && next !== worker) {
        worker?.removeEventListener('statechange', check);
        worker = next;
        worker.addEventListener('statechange', check, options);
      }
      if (!worker || worker.state === 'redundant') {
        finish(
          failedError(
            'error.shell.workerInstall',
            'The service worker could not be installed.',
          ),
        );
      }
    };
    signal.addEventListener('abort', () => finish(signal.reason), options);
    service.addEventListener('controllerchange', check, options);
    registration.addEventListener('updatefound', check, options);
    check();
  });
};

const waitForUpdate = (registration, signal) =>
  new Promise((resolve) => {
    let worker = null;
    let settled = false;
    let finish = () => {};
    const changed = () => {
      const state = worker?.state;
      const installed = state === 'installed' || state === 'activated';
      if (installed || state === 'redundant') finish();
    };
    const found = () => {
      worker = registration.installing;
      if (!worker) {
        finish();
        return;
      }
      worker.addEventListener('statechange', changed);
      changed();
    };
    finish = () => {
      if (settled) return;
      settled = true;
      registration.removeEventListener('updatefound', found);
      worker?.removeEventListener('statechange', changed);
      resolve();
    };
    signal.addEventListener('abort', finish, { once: true });
    registration.addEventListener('updatefound', found);
    registration.update().then(() => {
      if (!worker && !registration.installing && !registration.waiting) {
        finish();
      }
    }, finish);
  });

const untilRedundant = (worker, signal) =>
  new Promise((resolve, reject) => {
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    const finish = (error) => {
      listeners.abort();
      if (error) reject(error);
      else resolve();
    };
    const check = () => {
      if (worker.state === 'redundant') finish();
    };
    signal.addEventListener('abort', () => finish(signal.reason), options);
    worker.addEventListener('statechange', check, options);
    check();
  });

const hasWorker = (registration) =>
  Boolean(
    registration?.active || registration?.waiting || registration?.installing,
  );

const registerNew = async (service, signal) => {
  const options = { type: 'module', updateViaCache: 'none' };
  for (;;) {
    const found = await service.getRegistration();
    if (hasWorker(found)) return found;
    const registration = await service.register('/worker.js', options);
    const { active } = registration;
    if (!active) return registration;
    await registration.unregister();
    await untilRedundant(active, signal);
  }
};

const start = async (signal) => {
  signal.throwIfAborted();
  if (sessionStorage.getItem(BOOT_KEY) === location.href) {
    throw failedError(
      'error.shell.shellLoad',
      'The application shell could not be loaded.',
    );
  }
  const service = navigator.serviceWorker;
  let registration = await service.getRegistration();
  signal.throwIfAborted();
  if (!hasWorker(registration)) {
    const register = () => registerNew(service, signal);
    const lock = 'xxii:site-data-cleared';
    registration = await navigator.locks.request(lock, { signal }, register);
  } else if (service.controller) {
    await waitForUpdate(registration, signal);
    signal.throwIfAborted();
  }
  await waitForActivation(service, registration, signal);
  signal.throwIfAborted();
  sessionStorage.setItem(BOOT_KEY, location.href);
  location.reload();
};

const reasonOf = (error) => {
  if (typeof error?.message !== 'string') return String(error);
  const code = typeof error.code === 'string' ? ` [${error.code}]` : '';
  const head = `${error.name}${code}: ${error.message}`;
  return error.stack ? `${head}\n${error.stack}` : head;
};

const page = document.currentScript.startup;
if (page) page.running = true;
const deadline = page?.deadline ?? AbortSignal.timeout(35000);
const show =
  page?.failed ??
  (() => {
    const status = document.querySelector('[role="status"]');
    const retry = document.querySelector('button');
    status.textContent = 'Could not start XXII Chat.';
    import('./locale.js').then(
      ({ t }) => {
        status.textContent = t('error.shell.start');
      },
      () => {},
    );
    retry.hidden = false;
    retry.onclick = () => {
      sessionStorage.removeItem(BOOT_KEY);
      location.reload();
    };
  });
let isReported = false;
const failed = (error) => {
  show();
  if (isReported) return;
  isReported = true;
  console.error(`${FAILED}: ${reasonOf(error)}`);
};
deadline.addEventListener('abort', () => failed(deadline.reason), {
  once: true,
});
start(deadline).catch(failed);
