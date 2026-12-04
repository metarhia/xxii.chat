'use strict';

const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { materialize, Replica } = require('globalstorage');

const backendReplica = async ({ db, config, domain }) => {
  const path = await mkdtemp(join(tmpdir(), 'xxii-backend-replica-'));
  const previous = { replica: db.replica, persist: config.persist };
  const invalidate = () => {
    domain.protected.scopes.clear();
    domain.protected.scopeCount = null;
    domain.blobs.usage.clear();
    domain.conversation.reset();
  };
  const validate = (record) => {
    const data = materialize(record.state);
    switch (record.entity) {
      case 'opaque-operation':
      case 'opaque-envelope':
        return domain.protected.validRecord(record, data);
      case 'opaque-blob':
        return domain.blobs.validRecord(record, data);
      case 'conversation-evidence':
        return domain.conversation.validRecord(record, data);
      case 'opaque-scope':
        return (
          !record.deleted &&
          record.scope === 'local:opaque-scopes' &&
          /^opaque-scope-[a-f0-9]{64}$/.test(record.id) &&
          data.registered === true &&
          Object.keys(data).length === 1
        );
      default:
        return false;
    }
  };
  let replica = null;
  const restart = async ({ clear = false } = {}) => {
    await replica?.close();
    invalidate();
    if (clear) await rm(path, { recursive: true, force: true });
    replica = new Replica({ path, validate });
    await replica.open();
    db.replica = replica;
  };
  const close = async () => {
    try {
      await replica?.close();
    } finally {
      db.replica = previous.replica;
      config.persist = previous.persist;
      invalidate();
      await rm(path, { recursive: true, force: true });
    }
  };
  config.persist = true;
  return { path, reset: () => restart({ clear: true }), restart, close };
};

module.exports = { backendReplica };
