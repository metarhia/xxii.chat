import { isText } from './view.js';

const KINDS = ['chats', 'feeds', 'contacts'];
const MAX_HIDDEN = 10000;

const isId = (value) => isText(value, 128) && value !== '';

const createState = () => ({
  chats: new Map(),
  feeds: new Map(),
  contacts: new Map(),
});

const EMPTY = createState();

const stateOfView = (list) => {
  const state = createState();
  for (const { kind, id, at } of list) {
    if (KINDS.includes(kind) && isId(id)) state[kind].set(id, at);
  }
  return state;
};

const isReturning = (summary, me, at) => {
  const last = summary?.last;
  if (!last || last.type !== 'message' || last.userId === me) return false;
  return (last.body?.timestamp ?? last.period) > at;
};

class Hidden {
  #state = EMPTY;
  #scope = '';
  #hub;
  #canUse;

  constructor(hub, canUse, onChange) {
    this.#hub = hub;
    this.#canUse = canUse;
    hub.subscribe('hidden', (items) => {
      this.#state = stateOfView(items);
      this.#scope = hub.scope();
      onChange();
    });
  }

  #view() {
    return this.#canUse() && this.#scope === this.#hub.scope()
      ? this.#state
      : EMPTY;
  }

  has(kind, id) {
    return this.#view()[kind].has(id);
  }

  showsContact(peer, entry) {
    if (entry?.state === 'incoming' && !entry.blocked) return true;
    return !this.has('contacts', peer);
  }

  size(kind) {
    return this.#view()[kind].size;
  }

  hiddenAt(kind, id) {
    return this.#view()[kind].get(id) ?? 0;
  }

  ids(kind) {
    return Array.from(this.#view()[kind].keys());
  }

  hide(kind, id, at = Date.now()) {
    if (!this.#canUse() || !isId(id) || this.size(kind) >= MAX_HIDDEN) {
      return false;
    }
    const stamp = kind === 'contacts' ? at : 0;
    const fields = { kind, id, at: stamp };
    return this.#hub.write('hidden', {
      type: 'put',
      key: `${kind}:${id}`,
      fields,
    });
  }

  restore(kind, id) {
    if (!this.has(kind, id)) return false;
    return this.#hub.write('hidden', { type: 'remove', key: `${kind}:${id}` });
  }
}

export { Hidden, isReturning };
