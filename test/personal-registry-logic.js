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
    ['install', 'xxii:language'],
    ['account', 'xxii:settings'],
    ['account', 'xxii:drafts:chat/reply'],
    ['account', 'xxii:speech-language:en'],
    ['account', 'xxii:conflicts:note'],
    ['private', 'xxii:ice'],
    ['private', 'xxii:destinations'],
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

test('written values follow the registered shapes only', async () => {
  const { checkValue, checkStored } = await registry;
  assert.equal(checkValue('app-settings', 'theme', 'light'), true);
  assert.equal(checkValue('app-settings', 'theme', 'pink'), false);
  assert.equal(checkValue('call-settings', 'recordingTarget', 'folder'), false);
  assert.equal(checkValue('ice', 'a', 1), false);
  assert.equal(checkStored('blocked-contacts', 'b-d1', 1), true);
  assert.equal(checkStored('blocked-contacts', 'flag', true), false);
});

test('an accepted group is kept by its scope and position', async () => {
  const { checkValue } = await registry;
  const { isRecordId } = await import('../application/static/personal-list.js');
  const id = 'A'.repeat(22);
  for (const scope of [`chat:ordinary:${id}`, `chat:closed:${id}`]) {
    assert.equal(checkValue('accepted-groups', 'key', scope), true, scope);
    assert.equal(isRecordId(`accepted-groups:${scope}`), true, scope);
  }
  for (const scope of [`chat:open:${id}`, 'chat:closed:abc', id]) {
    assert.equal(checkValue('accepted-groups', 'key', scope), false, scope);
  }
  assert.equal(checkValue('accepted-groups', 'on', true), true);
  assert.equal(checkValue('accepted-groups', 'since', 1), true);
  for (const since of [0, -1, 1.5, 2 ** 53]) {
    assert.equal(checkValue('accepted-groups', 'since', since), false);
  }
});

test('a vouched pair names one conversation and two digests', async () => {
  const { checkValue } = await registry;
  const { targetOf } = await import('../application/static/personal-merge.js');
  const { isRecordId } = await import('../application/static/personal-list.js');
  const low = 'a'.repeat(64);
  const high = 'f'.repeat(64);
  const conversation = `${low}_${high}`;
  assert.equal(checkValue('direct-pairs', 'key', conversation), true);
  assert.equal(isRecordId(targetOf('direct-pairs', conversation)), true);
  assert.equal(checkValue('direct-pairs', 'key', `${high}_${low}`), false);
  assert.equal(checkValue('direct-pairs', 'request', low), true);
  for (const digest of [low.toUpperCase(), low.slice(1), '']) {
    assert.equal(checkValue('direct-pairs', 'accept', digest), false);
  }
});

test('a stored personal file names its key and details', async () => {
  const { isFileItem, isOutgoingFile, blobsOf, checkValue } = await registry;
  const blob = 'ab'.repeat(32);
  const details = 'cd'.repeat(32);
  const key = `${'K'.repeat(42)}A`;
  const media = { name: 'r.webm', mime: 'video/webm', size: 10 };
  const stored = { ...media, blob, key, details };
  assert.equal(isFileItem(stored), true);
  assert.equal(isFileItem({ ...stored, details: '' }), true);
  for (const bad of [
    { ...media, blob, details },
    { ...stored, key: '' },
    { ...stored, details: 'x' },
    { ...stored, extra: 1 },
  ]) {
    assert.equal(isFileItem(bad), false);
  }
  const local = `${'L'.repeat(21)}A`;
  assert.equal(isOutgoingFile({ ...media, local }), true);
  assert.equal(isOutgoingFile({ ...media, local, blob }), false);
  assert.equal(isOutgoingFile({ ...media, local, key }), false);
  assert.equal(checkValue('profile', 'avatar', stored), true);
  assert.deepEqual(blobsOf('profile', { avatar: stored }), [blob, details]);
  const plain = { avatar: { ...stored, details: '' } };
  assert.deepEqual(blobsOf('profile', plain), [blob]);
});

test('a shared record keeps its token and the file it gives', async () => {
  const { blobsOf, checkValue, isPaged, newestOf } = await registry;
  const blob = 'ab'.repeat(32);
  const key = `${'K'.repeat(42)}A`;
  const file = { name: 'r.webm', mime: 'video/webm', size: 10, blob, key };
  const stored = { ...file, details: '' };
  const token = `${'T'.repeat(42)}A`;
  assert.equal(checkValue('shared', 'token', token), true);
  assert.equal(checkValue('shared', 'token', 'short'), false);
  assert.equal(checkValue('shared', 'file', stored), true);
  assert.equal(checkValue('shared', 'at', 5), true);
  assert.deepEqual(blobsOf('shared', { file: stored }), [blob]);
  assert.equal(isPaged('shared'), true);
  const newer = newestOf('shared', 'x', { at: 7 });
  assert.ok(newer < newestOf('shared', 'y', { at: 3 }));
});
