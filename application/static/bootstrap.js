const BOOT_KEY = 'xxii:starting';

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
        finish(new Error('The service worker could not be installed.'));
      }
    };
    signal.addEventListener('abort', () => finish(signal.reason), options);
    service.addEventListener('controllerchange', check, options);
    registration.addEventListener('updatefound', check, options);
    check();
  });
};

const start = async (signal) => {
  signal.throwIfAborted();
  if (sessionStorage.getItem(BOOT_KEY) === location.href) {
    throw new Error('The application shell could not be loaded.');
  }
  const service = navigator.serviceWorker;
  if (!service.controller) {
    let registration = await service.getRegistration();
    signal.throwIfAborted();
    if (
      !registration?.active &&
      !registration?.waiting &&
      !registration?.installing
    ) {
      registration = await service.register('/worker.js', {
        type: 'module',
        updateViaCache: 'none',
      });
    }
    await waitForActivation(service, registration, signal);
  }
  signal.throwIfAborted();
  sessionStorage.setItem(BOOT_KEY, location.href);
  location.reload();
};

const page = document.currentScript.startup;
const deadline = page?.deadline ?? AbortSignal.timeout(35000);
const failed =
  page?.failed ??
  (() => {
    const status = document.querySelector('[role="status"]');
    const retry = document.querySelector('button');
    status.textContent = 'Could not start XXII Chat.';
    retry.hidden = false;
    retry.onclick = () => {
      sessionStorage.removeItem(BOOT_KEY);
      location.reload();
    };
  });
if (!page) deadline.addEventListener('abort', failed, { once: true });
start(deadline).catch(failed);
