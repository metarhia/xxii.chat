'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const build = require('./fixtures/multi-device/personal-build.js');
const {
  openProductStorage,
  seedProduct,
} = require('./fixtures/multi-device/storage.js');

const STATIC = '../application/static/';
const PERMISSIONS = ['read-personal', 'write-personal'];
const PEER = 'e'.repeat(64);
const NOTE = 'note-f8015175-fc40-4216-bb89-0f619761651d';
const QUOTE = 'note-e8015175-fc40-4216-bb89-0f619761651d';

test('approval binds each merge to its original installations', async (t) => {
  const lib = await build.load();
  const { createEnrollmentMerge } = await import(
    STATIC + 'enrollment-merge.js'
  );
  const { editDraft } = await import(STATIC + 'drafts-merge.js');
  const { targetOf } = await import(STATIC + 'personal-merge.js');
  const source = await build.createUser(lib, 'merge-source');
  const dest = await build.createUser(lib, 'merge-destination');
  const { userId: from } = source;
  const { userId: to } = dest;
  const joining = source.devices.a;
  const { deviceId } = joining;
  const admit = await build.admitStep(
    lib,
    null,
    await dest.state(),
    dest.devices.a,
    joining,
    PERMISSIONS,
    'full',
    1,
  );
  await dest.store.submit(admit.text);
  const storage = await openProductStorage();
  t.after(() => storage.close());
  const { productId, findProductRecord } = await import(
    STATIC + 'storage-schema.js'
  );
  const { personalScope } = lib.scopes;
  const namespace = await lib.protectedRecords.protectedNamespace(
    from,
    personalScope(from),
  );
  const materialize = (entity, key, fields) => ({
    entity,
    target: targetOf(entity, key),
    data: lib.gs.assign(fields, { time: 1, replica: 'source' }),
  });
  const draft = {
    ...editDraft({}, deviceId, { text: 'Draft from the source' }, 10),
    key: 'general',
  };
  const privateDraft = {
    ...editDraft({}, deviceId, { text: 'Private draft' }, 11),
    key: 'unlisted',
  };
  const deltas = [
    materialize('app-settings', 'main', { theme: 'light', density: 'compact' }),
    materialize('drafts', 'general', draft),
    materialize('drafts', 'unlisted', privateDraft),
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
    const id = await productId(entity, namespace, target);
    const tag = lib.gs.assign(
      { externalId: target },
      { time: 0, replica: 'xxii' },
    );
    await storage.joinDelta(
      id,
      { ...data, ...tag },
      { entity, scope: namespace, sync: 'local' },
    );
  }
  await seedProduct(storage, 'chat', 'general', 'hosted:chat:general', {
    name: 'General',
  });
  await seedProduct(storage, 'chat', 'unlisted', 'hosted:chat:unlisted', {
    name: 'Unlisted',
    visibility: 'unlisted',
  });
  await seedProduct(storage, 'message', 'm1', 'hosted:chat:general', {
    chat: 'general',
  });
  const addresses = { owner: from, items: [{ peer: PEER, name: 'Contact' }] };
  const settingsTarget = targetOf('app-settings', 'main');
  const targetData = new Map([[settingsTarget, { theme: 'system' }]]);
  const draftTarget = targetOf('drafts', 'general');
  targetData.set(draftTarget, {
    key: 'general',
    ...editDraft({}, deviceId, {}, 20),
  });
  let own = { userId: from, deviceId, enrolled: null };
  let keyAccess = false;
  const identity = {
    api: { identity: async () => own },
    useMembership: (read) =>
      read(own.userId === from ? source.store : dest.store),
  };
  const applied = [];
  const personal = {
    state: () => ({
      state: 'ready',
      scope: personalScope(to),
      deviceId,
      keys: { keys: keyAccess ? 1 : 0 },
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
  const id = lib.ids.randomId();
  const request = { id, to, review, perms: PERMISSIONS, addresses };
  await assert.rejects(
    merge.stage({ ...request, perms: ['read-personal'] }),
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
  assert.equal((await reopened.resume()).state, 'pending');
  keyAccess = true;
  assert.equal((await reopened.resume()).state, 'complete');
  assert.deepEqual(targetData.get(settingsTarget), {
    theme: 'system',
    density: 'compact',
  });
  assert.equal(targetData.get(draftTarget).seed, undefined);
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

test('destination drafts and clears supersede imported text', async () => {
  const { clearDraft, editDraft, resolveDraft } = await import(
    STATIC + 'drafts-merge.js'
  );
  const seed = { key: 'general', seed: 'Imported text' };
  assert.equal(resolveDraft(seed).current.text, 'Imported text');
  const destination = editDraft(
    {},
    'other-device',
    { text: 'Destination text' },
    9,
  );
  assert.equal(
    resolveDraft({ ...seed, ...destination }).current.text,
    'Destination text',
  );
  const clear = clearDraft(destination, 'other-device', 10);
  assert.deepEqual(resolveDraft({ ...seed, ...clear }), {
    current: null,
    conflicts: [],
  });
});
