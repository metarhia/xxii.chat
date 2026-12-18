'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const accounts = require('./fixtures/multi-device/account-build.js');
const {
  openProductStorage,
  seedProduct,
} = require('./fixtures/multi-device/storage.js');

const STATIC = '../application/static/';
const PEER = 'e'.repeat(64);
const NOTE = 'note-f8015175-fc40-4216-bb89-0f619761651d';
const QUOTE = 'note-e8015175-fc40-4216-bb89-0f619761651d';

test('approval binds each merge to its original installations', async (t) => {
  const { createEnrollmentMerge } = await import(
    `${STATIC}enrollment-merge.js`
  );
  const { targetOf } = await import(`${STATIC}personal-merge.js`);
  const { isPaged, newestOf } = await import(`${STATIC}personal-registry.js`);
  const alib = await accounts.load();
  const source = await accounts.createUser(alib, 'merge-source');
  const dest = await accounts.createUser(alib, 'merge-destination');
  const { userId: from } = source;
  const { userId: to } = dest;
  const joining = source.devices.a;
  const { deviceId } = joining;
  const admin = dest.devices.a;
  const pop = await alib.list.signPop({
    userId: to,
    action: 'add',
    device: joining.descriptor,
    signPrivate: joining.keys.signPrivate,
  });
  const added = await alib.list.createAdd({
    state: dest.state(),
    issuer: admin.deviceId,
    signPrivate: admin.keys.signPrivate,
    device: joining.descriptor,
    pop,
    seed: dest.seed(),
  });
  const storage = await openProductStorage();
  t.after(() => storage.close());
  const { productId, findProductRecord } = await import(
    `${STATIC}storage-schema.js`
  );
  const { personalScope } = await import(`${STATIC}scopes.js`);
  const { protectedNamespace } = await import(`${STATIC}protected-records.js`);
  const gs = await import(`${STATIC}globalstorage.js`);
  const namespace = await protectedNamespace(from, personalScope(from));
  const materialize = (entity, key, value) => {
    const target = targetOf(entity, key);
    const rank = () => ({ newest: newestOf(entity, target, value) });
    const fields = isPaged(entity) ? { ...value, ...rank() } : value;
    const data = gs.assign(fields, { time: 1, replica: 'source' });
    return { entity, target, data };
  };
  const draftOf = (key, text, mentions = []) => ({
    key,
    text,
    mentions,
    files: [],
    seen: 0,
  });
  const draft = draftOf('general', 'Draft from the source');
  const privateDraft = draftOf('unlisted', 'Private draft');
  const mentioned = draftOf('news', 'With a mention', [[PEER, 'Contact']]);
  const deltas = [
    materialize('app-settings', 'main', { theme: 'light', density: 'compact' }),
    materialize('drafts', 'general', draft),
    materialize('drafts', 'unlisted', privateDraft),
    materialize('drafts', 'news', mentioned),
    materialize('saved-messages', NOTE, {
      key: NOTE,
      on: true,
      text: 'Personal note',
      at: 2,
    }),
    materialize('saved-messages', QUOTE, {
      key: QUOTE,
      on: true,
      text: 'Other author',
      chat: 'unlisted',
      at: 3,
    }),
    materialize('followed-threads', 'general/m1', {
      key: 'general/m1',
      on: true,
      at: 4,
    }),
  ];
  for (const { entity, target, data } of deltas) {
    const id = productId(entity, namespace, target);
    await storage.joinDelta(id, data, {
      entity,
      scope: namespace,
      sync: 'local',
    });
  }
  await seedProduct(storage, 'chat', 'general', 'hosted:chat:general', {
    name: 'General',
  });
  await seedProduct(storage, 'chat', 'news', 'hosted:chat:news', {
    name: 'News',
  });
  await seedProduct(storage, 'chat', 'unlisted', 'hosted:chat:unlisted', {
    name: 'Unlisted',
    visibility: 'unlisted',
  });
  const addresses = { owner: from, items: [{ peer: PEER, name: 'Contact' }] };
  const settingsTarget = targetOf('app-settings', 'main');
  const targetData = new Map([[settingsTarget, { theme: 'system' }]]);
  const draftTarget = targetOf('drafts', 'general');
  targetData.set(draftTarget, draftOf('general', 'Destination text'));
  let own = { userId: from, deviceId, enrolled: null };
  const identity = {
    api: { identity: async () => own },
    useAccount: (read) =>
      read({
        state: () => (own.userId === from ? source.state() : added.state),
      }),
  };
  const applied = [];
  const personal = {
    state: () => ({
      state: 'ready',
      scope: personalScope(to),
      deviceId,
    }),
    async fillMissing(mutation, expected, options = {}) {
      const { target, fields } = mutation;
      assert.equal(expected.scope, personalScope(to));
      assert.equal(expected.deviceId, deviceId);
      assert.deepEqual(expected.enrollment, { id: own.enrolled.id, from });
      const prior = targetData.get(target);
      if (options.wholeRecord && prior) return;
      targetData.set(target, { ...fields, ...prior });
      applied.push(target);
    },
  };
  const create = () =>
    createEnrollmentMerge({
      storage,
      identity,
      personal,
    });
  const merge = create();
  const review = await merge.inspect(addresses);
  assert.deepEqual(review.counts, {
    app: 2,
    call: 0,
    contacts: 1,
    drafts: 1,
    notes: 1,
    follows: 1,
  });
  assert.ok(!JSON.stringify(review).includes('Other author'));
  assert.ok(!JSON.stringify(review).includes('Private draft'));
  assert.ok(!JSON.stringify(review).includes('With a mention'));
  const id = alib.ids.randomId();
  const request = { id, to, review, kind: 'full', addresses };
  await assert.rejects(
    merge.stage({ ...request, kind: 'storage' }),
    /merge-permission/,
  );
  const different = { ...addresses, items: [{ peer: PEER, name: 'Changed' }] };
  await assert.rejects(
    merge.stage({ ...request, addresses: different }),
    /merge-changed/,
  );
  await merge.stage(request);
  await merge.verify({ id, from, to, deviceId });
  assert.deepEqual(await merge.resume(), { state: 'none' });

  own = { userId: to, deviceId, enrolled: { id, from, policy: 'merge' } };
  const reopened = create();
  assert.equal((await reopened.resume()).state, 'complete');
  assert.deepEqual(targetData.get(settingsTarget), {
    theme: 'system',
    density: 'compact',
  });
  assert.equal(targetData.get(draftTarget).text, 'Destination text');
  assert.deepEqual(targetData.get(targetOf('contacts', PEER)), {
    key: PEER,
    name: 'Contact',
    on: true,
    at: 0,
  });
  assert.equal(
    targetData.get(targetOf('saved-messages', NOTE)).text,
    'Personal note',
  );
  assert.equal(
    targetData.get(targetOf('followed-threads', 'general/m1')).on,
    true,
  );
  const count = applied.length;
  assert.equal((await create().resume()).state, 'complete');
  assert.equal(applied.length, count);
  const stored = await findProductRecord(storage, `enrollment-merge:${id}`, {
    entity: 'enrollment-merge',
    scope: `local:enrollment-merge:${from}`,
  });
  assert.equal(stored.data.items ?? null, null);
  assert.equal(stored.data.settings ?? null, null);
  assert.equal(stored.data.from, from);
});
