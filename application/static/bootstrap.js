const service = navigator.serviceWorker;
const status = document.querySelector('[role="status"]');
const retry = document.querySelector('button');
const BOOT_KEY = 'xxii:starting';

const controlled = (signal) => {
  if (service.controller) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const fail = () => reject(signal.reason);
    signal.addEventListener('abort', fail, { once: true });
    service.addEventListener(
      'controllerchange',
      () => {
        signal.removeEventListener('abort', fail);
        resolve();
      },
      { once: true, signal },
    );
  });
};

const start = async () => {
  retry.hidden = true;
  status.textContent = 'Starting XXII Chat…';
  try {
    if (sessionStorage.getItem(BOOT_KEY) === location.href) {
      throw new Error('The application shell could not be loaded.');
    }
    await service.register('/worker.js', {
      type: 'module',
      updateViaCache: 'none',
    });
    await controlled(AbortSignal.timeout(30000));
    sessionStorage.setItem(BOOT_KEY, location.href);
    location.reload();
  } catch {
    status.textContent = 'Could not start XXII Chat. Try again when connected.';
    retry.hidden = false;
  }
};

retry.onclick = () => {
  sessionStorage.removeItem(BOOT_KEY);
  start();
};
start();
