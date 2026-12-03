import { Emitter } from './metautil.js';
import { HOSTED_ENTITIES } from './hosted-service.js';
const PAGE = 64;
const QUEUE_LIMIT = 128;

class ChatProjection extends Emitter {
  #rows = new Map();
  #api = null;
  #running = Promise.resolve();
  #pending = 0;
  #report;
  #view = (event) => {
    this.#run(async () => {
      if (event?.reset) {
        this.#rows.clear();
        await this.emit('clear');
        await this.#load();
        return;
      }
      if (event?.reload) {
        const previous = this.#rows;
        this.#rows = new Map();
        try {
          await this.#load(previous);
        } catch (error) {
          this.#rows = previous;
          throw error;
        }
        const deltas = [];
        for (const [id, { entity }] of previous) {
          if (!this.#rows.has(id)) {
            deltas.push({ entity, target: id, data: {} });
          }
        }
        if (deltas.length > 0) {
          await this.emit('log', { deltas, origin: 'selection' });
        }
        return;
      }
      if (event?.accountChanged) {
        this.#rows.clear();
        await this.emit('clear');
        await this.#load();
        return;
      }
      const targets = (event?.records ?? []).map(({ id }) => id);
      for (let start = 0; start < targets.length; start += PAGE) {
        const wanted = targets.slice(start, start + PAGE);
        const { items } = await this.#api.read({ targets: wanted });
        const returned = new Set(items.map(({ id }) => id));
        for (const id of wanted) {
          if (!returned.has(id)) items.push({ id, value: null });
        }
        this.#apply(items, event.origin ?? 'sync');
      }
    });
  };

  constructor(report) {
    super();
    this.#report = report;
  }

  #run(action) {
    const result =
      this.#pending >= QUEUE_LIMIT
        ? Promise.reject(new Error('Chat command queue is full'))
        : this.#enqueue(action);
    result.catch(this.#report);
    return result;
  }

  #enqueue(action) {
    this.#pending++;
    const result = this.#running.then(action).finally(() => this.#pending--);
    this.#running = result.catch(() => {});
    return result;
  }

  async bind(metacom) {
    await metacom.load('chat');
    const api = metacom.api.chat;
    this.#api?.off('view', this.#view);
    this.#api = api;
    api.on('view', this.#view);
    await this.#run(() => this.#load());
  }

  async #load(previous = this.#rows) {
    for (const entity of HOSTED_ENTITIES) {
      let after;
      do {
        const { items, next } = await this.#api.query({
          entity,
          after,
          limit: PAGE,
        });
        this.#apply(items, 'sync', previous);
        after = next ?? undefined;
      } while (after !== undefined);
    }
  }

  #apply(items, origin, previous = this.#rows) {
    const deltas = [];
    for (const { id, entity, revision, value } of items) {
      if (value === null) {
        const previous = this.#rows.get(id);
        if (!previous) continue;
        this.#rows.delete(id);
        deltas.push({ entity: previous.entity, target: id, data: {} });
      } else {
        if (!HOSTED_ENTITIES.includes(entity)) continue;
        const known = previous.get(id);
        if (
          known &&
          typeof revision === 'string' &&
          known.revision === revision
        ) {
          this.#rows.set(id, known);
          continue;
        }
        this.#rows.set(id, { entity, revision, value });
        deltas.push({ entity, target: id, data: value });
      }
    }
    if (deltas.length > 0) {
      this.emit('log', { deltas, origin }).catch(this.#report);
    }
  }

  get(id) {
    return this.#rows.get(id)?.value ?? null;
  }

  *keys(entity) {
    for (const [id, row] of this.#rows) {
      if (entity === undefined || row.entity === entity) yield id;
    }
  }

  assign(entity, target, fields) {
    const copy = structuredClone(fields);
    return this.#run(async () => {
      if (!this.#api) throw new Error('Chat storage is unavailable');
      const item = await this.#api.assign({ entity, target, fields: copy });
      if (item) this.#apply([item], 'this installation');
      return item;
    });
  }

  flush() {
    return this.#run(() => this.#api?.flush() ?? false);
  }
}

export { ChatProjection };
