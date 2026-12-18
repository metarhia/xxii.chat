const DEFAULT_LIMIT = 48;
const INITIAL_DELAY = 1000;
const MAX_DELAY = 30000;
const SVG = 'image/svg+xml';

const svgUrl = async (blob) => {
  const text = await blob.text();
  return `data:${SVG};charset=utf-8,${encodeURIComponent(text)}`;
};

const urlOf = (blob, mime) => {
  const isSvg = blob.type === SVG || mime === SVG;
  return isSvg ? svgUrl(blob) : URL.createObjectURL(blob);
};

const touch = (urls, checksum) => {
  const url = urls.get(checksum);
  if (url === undefined) return '';
  urls.delete(checksum);
  urls.set(checksum, url);
  return url;
};

class PreviewCache {
  #urls = new Map();
  #loads = new Map();
  #waiting = new Map();
  #timers = new Map();
  #epoch = 0;
  #seq = 0;
  #limit;
  #initial;
  #maxDelay;
  #pins;
  #show;
  #markWaiting;
  #loadFile;

  constructor({
    limit = DEFAULT_LIMIT,
    initialDelay = INITIAL_DELAY,
    maxDelay = MAX_DELAY,
    pins,
    show,
    markWaiting,
    load,
  }) {
    this.#limit = limit;
    this.#initial = initialDelay;
    this.#maxDelay = maxDelay;
    this.#pins = pins;
    this.#show = show;
    this.#markWaiting = markWaiting;
    this.#loadFile = load;
  }

  get urls() {
    return this.#urls;
  }

  get(checksum) {
    return touch(this.#urls, checksum);
  }

  request(file) {
    const { checksum } = file;
    const ready = this.get(checksum);
    if (ready) return Promise.resolve(ready);
    const current = this.#loads.get(checksum);
    if (current) return current.promise;
    const id = ++this.#seq;
    const epoch = this.#epoch;
    const promise = this.#load(file, id, epoch);
    this.#loads.set(checksum, { id, promise });
    return promise;
  }

  remember(checksum, url) {
    const current = this.#urls.get(checksum);
    if (current === url) {
      touch(this.#urls, checksum);
      return;
    }
    this.#urls.delete(checksum);
    this.#urls.set(checksum, url);
    this.#show(checksum, url);
    if (current) URL.revokeObjectURL(current);
    this.trim();
  }

  trim() {
    const used = this.#pins();
    let spare = 0;
    for (const checksum of this.#urls.keys()) {
      if (!used.has(checksum)) spare++;
    }
    if (spare <= this.#limit) return;
    let extra = spare - this.#limit;
    const stale = [];
    for (const checksum of this.#urls.keys()) {
      if (extra === 0) break;
      if (used.has(checksum)) continue;
      stale.push(checksum);
      extra--;
    }
    for (const checksum of stale) {
      URL.revokeObjectURL(this.#urls.get(checksum));
      this.#urls.delete(checksum);
    }
  }

  drop() {
    this.#epoch++;
    for (const timer of this.#timers.values()) clearTimeout(timer);
    this.#timers.clear();
    for (const url of this.#urls.values()) URL.revokeObjectURL(url);
    this.#urls.clear();
    this.#waiting.clear();
    this.#loads.clear();
  }

  stored(checksum, find) {
    if (!this.#waiting.has(checksum)) return;
    if (!this.#pins().has(checksum)) {
      this.#cancel(checksum);
      this.#waiting.delete(checksum);
      return;
    }
    const file = find();
    if (!file) return;
    this.#cancel(checksum);
    this.request(file).catch(() => {});
  }

  async #load(file, id, epoch) {
    const { checksum } = file;
    try {
      const blob = await this.#loadFile(file);
      if (!this.#current(checksum, id, epoch)) return '';
      if (!blob) return this.#wait(file, epoch);
      const url = await urlOf(blob, file.mime);
      if (!this.#current(checksum, id, epoch)) {
        URL.revokeObjectURL(url);
        return '';
      }
      this.#cancel(checksum);
      this.#waiting.delete(checksum);
      this.remember(checksum, url);
      return url;
    } finally {
      const current = this.#loads.get(checksum);
      if (current?.id === id) this.#loads.delete(checksum);
    }
  }

  #current(checksum, id, epoch) {
    return epoch === this.#epoch && this.#loads.get(checksum)?.id === id;
  }

  #cancel(checksum) {
    clearTimeout(this.#timers.get(checksum));
    this.#timers.delete(checksum);
  }

  #wait(file, epoch) {
    const { checksum } = file;
    const previous = this.#waiting.get(checksum) ?? this.#initial;
    const delay = Math.min(previous * 2, this.#maxDelay);
    this.#waiting.set(checksum, delay);
    this.#markWaiting(checksum);
    this.#cancel(checksum);
    const timer = setTimeout(() => {
      this.#timers.delete(checksum);
      if (epoch !== this.#epoch || !this.#waiting.has(checksum)) return;
      if (!this.#pins().has(checksum)) {
        this.#waiting.delete(checksum);
        return;
      }
      this.request(file).catch(() => {});
    }, delay);
    this.#timers.set(checksum, timer);
    return '';
  }
}

export { PreviewCache };
