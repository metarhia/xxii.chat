import { delay } from './metautil.js';
import { formatList, t } from './locale.js';

const CLEARED_CHANNEL = 'xxii:site-data-cleared';
const ATTEMPTS = 5;
const RETRY_MS = 300;
const DATABASE_MS = 5000;

const each = async (items, remove) => {
  const results = await Promise.allSettled(items.map(remove));
  const failed = results.find(({ status }) => status === 'rejected');
  if (failed) throw failed.reason;
};

const unregisterWorkers = async ({ navigator }) => {
  const service = navigator.serviceWorker;
  if (!service) return;
  const registrations = await service.getRegistrations();
  await each(registrations, (registration) => registration.unregister());
};

const deleteBuckets = async ({ navigator }) => {
  const buckets = navigator.storageBuckets;
  if (!buckets) return;
  await each(await buckets.keys(), (name) => buckets.delete(name));
};

const deleteCaches = async ({ caches }) => {
  if (!caches) return;
  await each(await caches.keys(), (name) => caches.delete(name));
};

const deleteDatabase = (factory, name) =>
  new Promise((resolve, reject) => {
    const request = factory.deleteDatabase(name);
    const timer = setTimeout(() => {
      reject(new Error(`Database ${name} is still open`));
    }, DATABASE_MS);
    request.onsuccess = () => {
      clearTimeout(timer);
      resolve();
    };
    request.onerror = () => {
      clearTimeout(timer);
      reject(request.error);
    };
  });

const deleteDatabases = async ({ indexedDB }) => {
  if (!indexedDB) return;
  if (typeof indexedDB.databases !== 'function') {
    throw new Error('This browser cannot list its databases');
  }
  const found = await indexedDB.databases();
  await each(found, ({ name }) => deleteDatabase(indexedDB, name));
};

const removeEntry = async (root, name) => {
  for (let attempt = 1; ; attempt++) {
    try {
      await root.removeEntry(name, { recursive: true });
      return;
    } catch (error) {
      if (error.name === 'NotFoundError') return;
      if (attempt === ATTEMPTS) throw error;
    }
    await delay(RETRY_MS);
  }
};

const deleteFiles = async ({ navigator }) => {
  const storage = navigator.storage;
  if (typeof storage?.getDirectory !== 'function') return;
  const root = await storage.getDirectory();
  const names = [];
  for await (const name of root.keys()) names.push(name);
  await each(names, (name) => removeEntry(root, name));
};

const clearWebStorage = ({ localStorage, sessionStorage }) => {
  localStorage?.clear();
  sessionStorage?.clear();
};

const clearCookies = ({ document, location }) => {
  if (!document) return;
  const secure = location.protocol === 'https:' ? '; Secure' : '';
  const domains = ['', `; Domain=${location.hostname}`];
  const names = document.cookie
    .split(';')
    .map((pair) => pair.split('=')[0].trim())
    .filter(Boolean);
  for (const name of names) {
    for (const domain of domains) {
      document.cookie = `${name}=; Max-Age=0; Path=/${domain}${secure}`;
    }
  }
};

const STEPS = [
  ['service workers', unregisterWorkers],
  ['storage buckets', deleteBuckets],
  ['caches', deleteCaches],
  ['databases', deleteDatabases],
  ['files', deleteFiles],
  ['local storage', clearWebStorage],
  ['cookies', clearCookies],
];

const PART_KEYS = {
  'service workers': 'storage.part.serviceWorkers',
  'storage buckets': 'storage.part.buckets',
  caches: 'storage.part.caches',
  databases: 'storage.part.databases',
  files: 'storage.part.files',
  'local storage': 'storage.part.local',
  cookies: 'storage.part.cookies',
};

const partText = (part) => t(PART_KEYS[part]);

const partsText = (failed) =>
  formatList(failed.map(({ part }) => partText(part)));

const clearSiteData = async (scope = globalThis) => {
  const failed = [];
  for (const [part, clear] of STEPS) {
    try {
      await clear(scope);
    } catch (error) {
      failed.push({ part, error });
    }
  }
  return failed;
};

const announceCleared = () => {
  const channel = new BroadcastChannel(CLEARED_CHANNEL);
  channel.postMessage('cleared');
  channel.close();
};

const onCleared = (run) => {
  const untilClosed = () => new Promise(() => {});
  navigator.locks.request(CLEARED_CHANNEL, { mode: 'shared' }, untilClosed);
  const channel = new BroadcastChannel(CLEARED_CHANNEL);
  channel.addEventListener('message', () => run());
};

export { clearSiteData, partText, partsText };
export { announceCleared, onCleared };
