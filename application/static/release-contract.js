const VERSION_URL = '/manifest.json';
const WORKER_CONTRACT = 7;
const RELEASE_URL = `/.release-v${WORKER_CONTRACT}.json`;
const RELEASE_CACHE = `xxii.release.v${WORKER_CONTRACT}`;
const UPDATE_CHANNEL = `xxii:update:v${WORKER_CONTRACT}`;

export {
  RELEASE_CACHE,
  RELEASE_URL,
  UPDATE_CHANNEL,
  VERSION_URL,
  WORKER_CONTRACT,
};
