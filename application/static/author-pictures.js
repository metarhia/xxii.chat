const DELAY_MS = 50;
const BATCH = 64;

class AuthorPictures {
  #api = null;
  #lists = new Map();
  #asked = new Map();
  #wanted = new Map();
  #timer = null;
  #changed;

  constructor(changed) {
    this.#changed = changed;
  }

  bind(api) {
    this.#api = api;
    api.on('profiles', (event) => this.#note(event));
  }

  clear() {
    clearTimeout(this.#timer);
    this.#timer = null;
    this.#lists.clear();
    this.#asked.clear();
    this.#wanted.clear();
  }

  of(scope, userId) {
    const known = this.#lists.get(scope)?.get(userId);
    if (known !== undefined) return known;
    this.#want(scope, userId);
    return null;
  }

  #want(scope, userId) {
    if (!this.#api || !scope || !userId) return;
    const asked = this.#asked.get(scope) ?? new Set();
    if (asked.has(userId)) return;
    asked.add(userId);
    this.#asked.set(scope, asked);
    const wanted = this.#wanted.get(scope) ?? new Set();
    wanted.add(userId);
    this.#wanted.set(scope, wanted);
    this.#timer ??= setTimeout(() => this.#ask(), DELAY_MS);
  }

  #ask() {
    this.#timer = null;
    const wanted = this.#wanted;
    this.#wanted = new Map();
    for (const [chat, users] of wanted) {
      const all = [...users];
      for (let index = 0; index < all.length; index += BATCH) {
        this.#load(chat, all.slice(index, index + BATCH));
      }
    }
  }

  #load(chat, authors) {
    this.#api
      .profiles({ chat, authors })
      .then(({ items }) => this.#note({ chat, items }))
      .catch(() => {
        const asked = this.#asked.get(chat);
        for (const userId of authors) asked?.delete(userId);
      });
  }

  #note({ chat, items }) {
    if (items.length === 0) return;
    const list = this.#lists.get(chat) ?? new Map();
    for (const { userId, picture, op } of items) {
      list.set(userId, picture ? { picture, op } : null);
    }
    this.#lists.set(chat, list);
    this.#changed();
  }
}

export { AuthorPictures };
