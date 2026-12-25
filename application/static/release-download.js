const IDLE_MS = 30000;
const PARALLEL = 6;

const storeAsset = async (cache, url, integrity, signal) => {
  if (!/^\/[\w.-]+$/.test(url) || !/^sha256-[\w+/]{43}=$/.test(integrity)) {
    throw new Error(`Invalid release asset: ${url}`);
  }
  const response = await fetch(url, { cache: 'no-store', integrity, signal });
  if (!response.ok) throw new Error(`Asset ${url}: HTTP ${response.status}`);
  await cache.put(url, response);
};

const downloadAssets = async (cache, assets) => {
  const controller = new AbortController();
  const { signal } = controller;
  const urls = Object.keys(assets);
  let index = 0;
  let timer = null;
  const stop = () => {
    controller.abort(
      new DOMException('Release download stalled', 'TimeoutError'),
    );
  };
  const progress = () => {
    clearTimeout(timer);
    timer = setTimeout(stop, IDLE_MS);
  };
  const download = async () => {
    try {
      while (index < urls.length && !signal.aborted) {
        const url = urls[index++];
        await storeAsset(cache, url, assets[url], signal);
        progress();
      }
    } catch (error) {
      controller.abort(error);
    }
  };
  progress();
  try {
    await Promise.all(Array.from({ length: PARALLEL }, download));
    signal.throwIfAborted();
  } finally {
    clearTimeout(timer);
  }
};

export { downloadAssets };
