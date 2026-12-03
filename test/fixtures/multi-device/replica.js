'use strict';

const { mkdtempSync, rmSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { Replica } = require('globalstorage');

let root = null;

const durable = () => {
  if (root === null) {
    root = mkdtempSync(join(tmpdir(), 'xxii-replica-test-'));
    process.once('exit', () => rmSync(root, { recursive: true, force: true }));
  }
  return new Replica({ path: join(root, randomUUID()) });
};

const projection = (crdt, validate = () => true) => {
  const id = randomUUID();
  const rows = new Map();
  const applied = new Set();
  const changes = [];
  let time = 0;

  const merge = (deltas) => {
    const fresh = [];
    for (const delta of deltas) {
      const { id, target, entity, data } = delta;
      if (applied.has(id) || !validate(delta)) continue;
      const previous = rows.get(target);
      if (previous && previous.entity !== entity) continue;
      const state = crdt.merge(previous?.state ?? {}, data);
      rows.set(target, { entity, state });
      time = Math.max(time, crdt.latestTime(state));
      applied.add(id);
      changes.push(delta);
      fresh.push(delta);
    }
    return fresh;
  };

  return {
    get size() {
      return rows.size;
    },
    get position() {
      return changes.length;
    },
    get: (target) => {
      const row = rows.get(target);
      return row ? crdt.materialize(row.state) : null;
    },
    keys: (entity) =>
      [...rows].flatMap(([key, row]) =>
        entity === undefined || row.entity === entity ? [key] : [],
      ),
    assign: (entity, target, fields) => {
      const stamp = { time: ++time, replica: id };
      const data = crdt.assign(fields, stamp);
      const delta = { id: randomUUID(), entity, target, data };
      return merge([delta])[0] ?? null;
    },
    merge,
    since: (position) => ({ deltas: changes.slice(position) }),
  };
};

module.exports = { durable, projection };
