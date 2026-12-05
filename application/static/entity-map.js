const NONE = new Set();

class EntityMap extends Map {
  #ids = new Map();

  set(id, row) {
    const old = super.get(id);
    if (old && old.entity !== row.entity) this.#ids.get(old.entity).delete(id);
    const ids = this.#ids.get(row.entity);
    if (ids) ids.add(id);
    else this.#ids.set(row.entity, new Set([id]));
    return super.set(id, row);
  }

  delete(id) {
    const old = super.get(id);
    if (old) this.#ids.get(old.entity).delete(id);
    return super.delete(id);
  }

  clear() {
    this.#ids.clear();
    super.clear();
  }

  keys(entity) {
    if (entity === undefined) return super.keys();
    return (this.#ids.get(entity) ?? NONE).values();
  }
}

export { EntityMap };
