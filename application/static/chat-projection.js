import { Emitter, delay } from './metautil.js';
import { EntityMap } from './entity-map.js';
import { HOSTED_ENTITIES } from './hosted-service.js';
const PAGE = 64;
const QUEUE_LIMIT = 128;
const LOAD_ATTEMPTS = 5;
const LOAD_RETRY_MS = 200;

const update = (items, rows, previous = rows) => {
  const deltas = [];
  for (const { id, entity, scope, revision, value } of items) {
    if (value === null) {
      const old = rows.get(id);
      if (!old) continue;
      rows.delete(id);
      deltas.push({ entity: old.entity, target: id, data: {} });
    } else {
      if (!HOSTED_ENTITIES.includes(entity)) continue;
      const known = previous.get(id);
      if (
        known &&
        typeof revision === 'string' &&
        known.revision === revision
      ) {
        rows.set(id, known);
        continue;
      }
      rows.set(id, { entity, scope, revision, value });
      deltas.push({ entity, target: id, data: value });
    }
  }
  return deltas;
};

class ChatProjection extends Emitter {
  #rows = new EntityMap();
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
        await this.#reload();
        return;
      }
      if (event?.accountChanged) {
        this.#rows.clear();
        await this.emit('clear');
        await this.#load();
        return;
      }
      const changes = (event?.records ?? []).filter(
        ({ id, revision, scope }) => {
          const known = this.#rows.get(id);
          return (
            typeof revision !== 'string' ||
            revision !== known?.revision ||
            scope !== known?.scope
          );
        },
      );
      const targets = changes.map((record) =>
        record.scope ? record : record.id,
      );
      for (let start = 0; start < targets.length; start += PAGE) {
        const wanted = targets.slice(start, start + PAGE);
        const { items } = await this.#api.read({ targets: wanted });
        const returned = new Set(items.map(({ id }) => id));
        for (const target of wanted) {
          const id = typeof target === 'string' ? target : target.id;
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
    await this.#run(() => this.#loadFirst());
  }

  async *#pages() {
    for (const entity of HOSTED_ENTITIES) {
      let after;
      do {
        const { items, next } = await this.#api.query({
          entity,
          after,
          limit: PAGE,
        });
        yield items;
        after = next ?? undefined;
      } while (after !== undefined);
    }
  }

  async #loadFirst() {
    for (let attempt = 1; attempt < LOAD_ATTEMPTS; attempt++) {
      try {
        await this.#load();
        return;
      } catch {
        await delay(LOAD_RETRY_MS * attempt);
      }
    }
    await this.#load();
  }

  async #load() {
    for await (const items of this.#pages()) this.#apply(items, 'sync');
  }

  async #reload() {
    const previous = this.#rows;
    const rows = new EntityMap();
    const deltas = [];
    for await (const items of this.#pages()) {
      deltas.push(...update(items, rows, previous));
    }
    for (const [id, { entity }] of previous) {
      if (!rows.has(id)) deltas.push({ entity, target: id, data: {} });
    }
    this.#rows = rows;
    if (deltas.length > 0) {
      await this.emit('log', { deltas, origin: 'selection' });
    }
  }

  #apply(items, origin) {
    const deltas = update(items, this.#rows);
    if (deltas.length > 0) {
      this.emit('log', { deltas, origin }).catch(this.#report);
    }
  }

  get(id) {
    return this.#rows.get(id)?.value ?? null;
  }

  keys(entity) {
    return this.#rows.keys(entity);
  }

  assign(entity, target, fields) {
    const copy = structuredClone(fields);
    return this.#run(async () => {
      if (!this.#api) throw new Error('Chat storage is unavailable');
      const container = copy.feed ?? copy.chat;
      const scope =
        this.#rows.get(target)?.scope ?? this.#rows.get(container)?.scope;
      const request = { entity, target, fields: copy };
      if (scope) request.scope = scope;
      const item = await this.#api.assign(request);
      if (item) this.#apply([item], 'this installation');
      return item;
    });
  }

  async flush() {
    await this.#running;
    return this.#api?.flush() ?? false;
  }
}

export { ChatProjection };
