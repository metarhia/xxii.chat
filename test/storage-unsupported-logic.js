'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../application/static/application.js');

const page = () => {
  const events = [];
  const logged = [];
  return {
    events,
    logged,
    storageError: '',
    logger: { log: (text) => logged.push(text) },
    emit: (name, data) => events.push([name, data]),
  };
};

test('an unsupported storage broadcast reaches the page', async () => {
  const { Application, STORAGE_UNSUPPORTED, listenStorage } = await load();
  const { t } = await import('../application/static/locale.js');
  const message = t('error.shell.storageUnsupported');
  assert.equal(STORAGE_UNSUPPORTED, 'error.shell.storageUnsupported');
  assert.equal(
    message,
    'Local storage was created by an earlier version; clear site data to ' +
      'continue',
  );
  const app = page();
  const metacom = { api: {} };
  const unsupported = () => Application.prototype.storageUnsupported.call(app);
  listenStorage(metacom, unsupported);
  metacom.api.storage.emit('unsupported', {});
  metacom.api.storage.emit('unsupported', {});
  assert.equal(app.storageError, message);
  assert.deepEqual(app.logged, [message]);
  assert.deepEqual(app.events, [
    ['storage', { state: 'unsupported', message }],
  ]);
});

test('the storage listener keeps an already loaded unit', async () => {
  const { listenStorage } = await load();
  const { Emitter } = await import('../application/static/metautil.js');
  const unit = new Emitter();
  unit.state = async () => ({});
  const metacom = { api: { storage: unit } };
  let calls = 0;
  listenStorage(metacom, () => calls++);
  assert.equal(metacom.api.storage, unit);
  unit.emit('unsupported', {});
  assert.equal(calls, 1);
});
