'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const registry = import('../application/static/personal-registry.js');
const settings = import('../application/static/app-settings.js');
const calls = import('../application/static/call-settings.js');

const keys = import('../application/static/preference-keys.js');

test('the registry classifies preference and transient keys', async () => {
  const { classify } = await registry;
  const { preferenceKey } = await keys;
  const groups = [
    ['install', 'xxii:devices'],
    ['install', 'xxii:sidebar'],
    ['account', 'xxii:settings'],
    ['account', 'xxii:drafts:chat/reply'],
    ['account', 'xxii:speech-language:en'],
    ['private', 'xxii:ice'],
    ['private', 'xxii:destinations'],
    ['private', 'xxii:video-share:abc'],
    ['private', 'xxii:published-recordings:abc'],
  ];
  for (const [group, key] of groups) {
    assert.equal(preferenceKey(key).group, group);
    const kind = group === 'private' ? 'private' : 'replica';
    const scope = group === 'private' ? 'secret' : 'device';
    assert.equal(classify(kind, key).scope, scope);
    assert.notEqual(classify(kind, key).category, 'unclassified');
  }
  assert.equal(
    classify('sessionStorage', 'xxii:chat:account').category,
    'tab-state',
  );
  assert.equal(preferenceKey('xxii:personal-imported'), null);
  assert.equal(preferenceKey('xxii:peer'), null);
  assert.equal(classify('opfs', 'something').scope, 'device');
});

test('secrets, machine ids and identity never become portable', async () => {
  const { classify, CATEGORIES } = await registry;
  assert.equal(classify('private', 'xxii:ice').scope, 'secret');
  assert.equal(classify('private', 'xxii:destinations').scope, 'secret');
  assert.equal(classify('replica', 'xxii:devices').scope, 'device');
  assert.equal(classify('opfs', 'identity').scope, 'never');
  assert.equal(classify('opfs', 'membership').scope, 'never');
  assert.equal(classify('handles', 'recording-folder'), null);
  const synced = CATEGORIES.filter((one) => one.entity !== '');
  assert.ok(synced.every((one) => one.scope === 'portable'));
  const names = new Set(synced.map((one) => one.id));
  for (const secret of ['turn-servers', 'streaming-destinations']) {
    assert.equal(names.has(secret), false);
  }
});

test('registry defaults match the settings modules', async () => {
  const { defaultsOf, CATEGORIES } = await registry;
  const app = await settings;
  const call = await calls;
  assert.deepEqual(defaultsOf('app-settings'), app.DEFAULTS);
  assert.deepEqual(defaultsOf('call-settings'), call.DEFAULTS);
  const specs = CATEGORIES.find((one) => one.id === 'app-settings').fields;
  for (const name of Object.keys(app.OPTIONS)) {
    assert.deepEqual(specs[name].options, app.OPTIONS[name]);
  }
  const callSpecs = CATEGORIES.find((one) => one.id === 'call-settings').fields;
  for (const name of Object.keys(call.OPTIONS)) {
    assert.deepEqual(callSpecs[name].options, call.OPTIONS[name]);
  }
});

test('machine-bound call settings are not portable', async () => {
  const { portableFields } = await registry;
  const names = portableFields('call-settings');
  for (const retired of ['recordingTarget', 'recordingSegment']) {
    assert.equal(names.includes(retired), false);
  }
  assert.equal(names.includes('recordingQuality'), true);
});

const delta = (entity, target, fields) => {
  const data = {};
  for (const name of Object.keys(fields)) {
    data[name] = { $lww: { value: fields[name], time: 1, replica: 'r' } };
  }
  return { id: 'p-1', entity, target, data };
};

test('signed call settings reject retired machine fields', async () => {
  const { validateDelta } = await registry;
  const old = delta('call-settings', 'call-settings:main', {
    mirror: false,
    recordingSegment: 10,
  });
  assert.equal(validateDelta({ delta: old }), 'field/recordingSegment');
  assert.equal(
    validateDelta({ delta: old, header: {} }),
    'field/recordingSegment',
  );
});

test('the validator accepts registered shapes only', async () => {
  const { validateDelta } = await registry;
  const check = (d) => validateDelta({ delta: d });
  assert.equal(
    check(delta('app-settings', 'app-settings:main', { theme: 'light' })),
    true,
  );
  assert.equal(check(delta('ice', 'ice:main', { a: 1 })), 'entity');
  assert.equal(
    check(delta('app-settings', 'other:main', { theme: 'light' })),
    'target',
  );
  assert.equal(
    check(delta('app-settings', 'app-settings:main', { theme: 'pink' })),
    'field/theme',
  );
  assert.equal(
    check(
      delta('call-settings', 'call-settings:main', {
        recordingTarget: 'folder',
      }),
    ),
    'field/recordingTarget',
  );
  assert.equal(
    check(delta('blocked-contacts', 'blocked-contacts:p', { 'b-d1': 1 })),
    true,
  );
  assert.equal(
    check(delta('blocked-contacts', 'blocked-contacts:p', { flag: true })),
    'field/flag',
  );
  const nested = {
    id: 'p-1',
    entity: 'profile',
    target: 'profile:main',
    data: { a: { b: { $lww: { value: 1, time: 1, replica: 'r' } } } },
  };
  assert.equal(check(nested), 'field');
});
