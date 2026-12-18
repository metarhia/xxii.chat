import { placeOf } from './chat-window.js';

const textOf = (value) => (typeof value === 'string' ? value : '');
const numberOf = (value) => (typeof value === 'number' ? value : 0);

class LiveCalls {
  #calls = new Map();

  get(call) {
    return this.#calls.get(call) ?? null;
  }

  has(call) {
    return this.#calls.has(call);
  }

  inChat(chat) {
    let first = null;
    for (const live of this.#calls.values()) {
      if (live.chat === chat && (!first || live.call < first.call)) {
        first = live;
      }
    }
    return first;
  }

  update(data, guest = false) {
    const live = {
      call: data.call,
      guest,
      chat: placeOf(textOf(data.chat))?.chat ?? '',
      count: numberOf(data.count),
      started: numberOf(data.started),
    };
    this.#calls.set(live.call, live);
    return live;
  }

  end(call) {
    this.#calls.delete(call);
  }

  clear() {
    this.#calls.clear();
  }

  async reload(load) {
    const known = new Set();
    for (const live of this.#calls.values()) {
      if (!live.guest) known.add(live.call);
    }
    const list = await load();
    if (!Array.isArray(list)) return null;
    const listed = new Set();
    const fresh = [];
    for (const item of list) {
      if (typeof item?.call !== 'string') continue;
      if (this.get(item.call)?.guest) continue;
      listed.add(item.call);
      const isEnded = known.has(item.call) && !this.#calls.has(item.call);
      if (!isEnded) fresh.push(item);
    }
    const gone = Array.from(known).filter((call) => !listed.has(call));
    return { fresh, gone };
  }
}

export { LiveCalls };
