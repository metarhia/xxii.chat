import { fail } from './canonical.js';
import { canonical } from './globalstorage.js';
import { isDeviceId, isEventId, isRandomId, isUserId } from './ids.js';
import { checkValue, portableFields } from './personal-registry.js';
import { SETTINGS_KEY, targetOf } from './personal-merge.js';
import { deviceOf } from './account-list.js';
import { personalScope } from './scopes.js';
import {
  CONTACTS,
  DRAFTS,
  SAVED,
  FOLLOWED,
  MAX_ITEMS,
  MAX_STAGE,
} from './enrollment-content.js';
import { inspectItems, publicItem, validItems } from './enrollment-content.js';
import { protectedNamespace, readProtectedValue } from './protected-records.js';
import { forEachPage } from './query-pages.js';
import { findProductRecord, productData, productId } from './storage-schema.js';
import { productRecord } from './storage-schema.js';

const ENTITY = 'enrollment-merge';
const SETTINGS = ['app-settings', 'call-settings'];
const encoder = new TextEncoder();

const idOf = (id) => `${ENTITY}:${id}`;

const localScope = (userId) => `local:${ENTITY}:${userId}`;

const textOf = canonical;

const countOfItems = (items) => {
  const counts = { contacts: 0, drafts: 0, notes: 0, follows: 0 };
  for (const { entity } of items) {
    if (entity === CONTACTS) counts.contacts++;
    else if (entity === DRAFTS) counts.drafts++;
    else if (entity === SAVED) counts.notes++;
    else if (entity === FOLLOWED) counts.follows++;
  }
  return counts;
};

const settingsOf = (entity, value) =>
  Object.fromEntries(
    portableFields(entity)
      .filter(
        (name) =>
          name !== 'title' &&
          Object.hasOwn(value, name) &&
          checkValue(entity, name, value[name]),
      )
      .map((name) => [name, value[name]]),
  );

const countOf = (settings, items) => ({
  app: Object.keys(settings['app-settings']).length,
  call: Object.keys(settings['call-settings']).length,
  ...countOfItems(items),
});

const isCount = (value) =>
  Number.isInteger(value) && value >= 0 && value <= MAX_ITEMS;

const validCounts = (counts) =>
  Number.isInteger(counts?.app) &&
  counts.app >= 0 &&
  counts.app <= portableFields('app-settings').length &&
  Number.isInteger(counts.call) &&
  counts.call >= 0 &&
  counts.call < portableFields('call-settings').length &&
  isCount(counts.contacts) &&
  isCount(counts.drafts) &&
  isCount(counts.notes) &&
  isCount(counts.follows);

const matches = (record, { id, from, to, deviceId }) =>
  record?.id === id &&
  record.from === from &&
  record.to === to &&
  record.deviceId === deviceId;

const createEnrollmentMerge = ({ storage, identity, personal }) => {
  let running = null;
  let requested = false;

  const owner = () => identity.api.identity();
  const accountState = () => identity.useAccount((store) => store.state());

  const isFull = (state, deviceId) => {
    const device = deviceOf(state, deviceId);
    return device?.removed === 0 && device.kind === 'full';
  };

  const presentOf = (state) =>
    state.devices.filter((device) => device.removed === 0);

  const standalone = async () => {
    const own = await owner();
    if (!own || own.enrolled !== null) fail('pairing/merge-source');
    const state = await accountState();
    const { userId: from, deviceId } = own;
    const { head } = state;
    if (
      state.userId !== from ||
      state.admin !== deviceId ||
      presentOf(state).length !== 1 ||
      !isFull(state, deviceId)
    ) {
      fail('pairing/merge-source');
    }
    return { from, deviceId, head };
  };

  const inspect = async (addresses) => {
    const source = await standalone();
    const scope = personalScope(source.from);
    const namespace = await protectedNamespace(source.from, scope);
    const settings = {};
    for (const entity of SETTINGS) {
      const target = targetOf(entity, SETTINGS_KEY);
      const value = await readProtectedValue(
        storage,
        source.from,
        scope,
        target,
        entity,
      );
      settings[entity] = settingsOf(entity, value ?? {});
    }
    const items = await inspectItems({ storage, namespace, source, addresses });
    if (textOf(await standalone()) !== textOf(source)) {
      fail('pairing/merge-changed');
    }
    const review = {
      ...source,
      settings,
      items,
      counts: countOf(settings, items),
    };
    if (encoder.encode(textOf(review)).length > MAX_STAGE) {
      fail('pairing/merge-size');
    }
    return review;
  };

  const read = async (id, from) => {
    if (!isRandomId(id)) fail('pairing/merge-stage');
    const scope = localScope(from);
    const view = await findProductRecord(storage, idOf(id), {
      scope,
      entity: ENTITY,
    });
    if (view === null) return null;
    const record = view.data;
    if (
      view.entity !== ENTITY ||
      !record ||
      record.id !== id ||
      !isUserId(record.from) ||
      !isUserId(record.to) ||
      record.from === record.to ||
      !isDeviceId(record.deviceId) ||
      !isEventId(record.head) ||
      view.scope !== localScope(record.from) ||
      !validCounts(record.counts) ||
      !['staged', 'complete'].includes(record.status)
    ) {
      fail('pairing/merge-stage');
    }
    if (record.status === 'staged') {
      const settings = record.settings;
      if (!settings || typeof settings !== 'object') {
        fail('pairing/merge-stage');
      }
      for (const entity of SETTINGS) {
        const value = settings[entity];
        if (
          !value ||
          typeof value !== 'object' ||
          textOf(value) !== textOf(settingsOf(entity, value))
        ) {
          fail('pairing/merge-stage');
        }
      }
      if (
        !validItems(record.items, record) ||
        textOf(record.counts) !== textOf(countOf(settings, record.items))
      ) {
        fail('pairing/merge-stage');
      }
    } else {
      const { settings = null, items = null } = record;
      if (settings !== null || items !== null) fail('pairing/merge-stage');
    }
    return { record, revision: view.revision };
  };

  const save = async (record, revision) => {
    const target = idOf(record.id);
    const scope = localScope(record.from);
    const id = productId(ENTITY, scope, target);
    const data = productData(ENTITY, target, record);
    const options = { entity: ENTITY, scope, sync: 'local', revision };
    await storage.keys.loadOrCreate('xxii-enrollment', 'data');
    const saved =
      revision === null
        ? await storage.insert(data, { ...options, id, revision: undefined })
        : await storage.set(id, data, options);
    if (saved === false) fail('pairing/merge-changed');
  };

  const stage = async ({ id, to, review, kind, addresses }) => {
    if (!isRandomId(id) || !isUserId(to)) fail('pairing/merge-stage');
    if (kind !== 'full') fail('pairing/merge-permission');
    const current = await inspect(addresses);
    if (!review || textOf(current) !== textOf(review)) {
      fail('pairing/merge-changed');
    }
    if (review.from === to) fail('pairing/merge-source');
    const record = { ...review, id, to, status: 'staged' };
    const previous = await read(id, review.from);
    if (previous) {
      if (textOf(previous.record) !== textOf(record)) {
        fail('pairing/merge-stage');
      }
      return;
    }
    const source = await standalone();
    if (
      source.from !== record.from ||
      source.deviceId !== record.deviceId ||
      source.head !== record.head
    ) {
      fail('pairing/merge-changed');
    }
    await save(record, null);
  };

  const bindingOf = (own) => {
    const enrolled = own?.enrolled;
    if (enrolled?.policy !== 'merge') return null;
    return {
      id: enrolled.id,
      from: enrolled.from,
      to: own.userId,
      deviceId: own.deviceId,
    };
  };

  const verify = async (binding) => {
    const stored = await read(binding.id, binding.from);
    if (!matches(stored?.record, binding)) fail('pairing/merge-stage');
    const enrolled = bindingOf(await owner());
    if (enrolled && matches(stored.record, enrolled)) return;
    const source = await standalone();
    const { record } = stored;
    if (
      source.from !== record.from ||
      source.deviceId !== record.deviceId ||
      source.head !== record.head
    ) {
      fail('pairing/merge-source');
    }
  };

  const current = async () => {
    const binding = bindingOf(await owner());
    if (binding === null) return null;
    const stored = await read(binding.id, binding.from);
    if (!matches(stored?.record, binding)) fail('pairing/merge-stage');
    if (!matches(stored.record, bindingOf(await owner()) ?? {})) {
      fail('pairing/merge-changed');
    }
    return stored;
  };

  const sweep = async (kept) => {
    const binding = bindingOf(await owner());
    const gone = [];
    const query = { entity: ENTITY, limit: 128 };
    await forEachPage(storage, query, {}, (items) => {
      for (const item of items) {
        const row = productRecord(item);
        if (row === null) continue;
        const { id } = row.data;
        if (!kept.has(id) && id !== binding?.id) gone.push(row.recordId);
      }
    });
    for (const id of gone) await storage.delete(id);
  };

  const summaryOf = (record, code = '') =>
    record
      ? {
          state: record.status === 'complete' ? 'complete' : 'pending',
          counts: record.counts,
          code,
        }
      : { state: 'none' };

  const destinationReady = async (record) => {
    if (!matches(record, bindingOf(await owner()) ?? {})) return false;
    const scope = personalScope(record.to);
    const view = personal.state();
    if (
      view.state !== 'ready' ||
      view.scope !== scope ||
      view.deviceId !== record.deviceId
    ) {
      return false;
    }
    const state = await accountState();
    return state.userId === record.to && isFull(state, record.deviceId);
  };

  const apply = async () => {
    const stored = await current();
    const record = stored?.record;
    if (!record || record.status === 'complete') return summaryOf(record);
    const expected = {
      scope: personalScope(record.to),
      deviceId: record.deviceId,
      enrollment: { id: record.id, from: record.from },
    };
    for (const entity of SETTINGS) {
      const ready = await destinationReady(record);
      if (!ready) return summaryOf(record, 'merge/waiting');
      const fields = record.settings[entity];
      if (Object.keys(fields).length === 0) continue;
      const mutation = {
        entity,
        target: targetOf(entity, SETTINGS_KEY),
        fields,
      };
      await personal.fillMissing(mutation, expected);
    }
    for (const item of record.items) {
      const ready = await destinationReady(record);
      if (!ready) return summaryOf(record, 'merge/waiting');
      const { entity, key, fields } = item;
      if (entity === CONTACTS && key === record.to) continue;
      const allowed = await publicItem(storage, item);
      if (!allowed) continue;
      const mutation = { entity, target: targetOf(entity, key), fields };
      await personal.fillMissing(mutation, expected, { wholeRecord: true });
    }
    const ready = await destinationReady(record);
    if (!ready) return summaryOf(record, 'merge/waiting');
    const done = { ...record, status: 'complete', settings: null, items: null };
    await save(done, stored.revision);
    return summaryOf(done);
  };

  const resume = () => {
    requested = true;
    running ??= (async () => {
      let result;
      do {
        requested = false;
        result = await apply();
      } while (requested && result.state === 'pending');
      return result;
    })().finally(() => {
      running = null;
    });
    return running;
  };

  return {
    inspect,
    stage,
    verify,
    resume,
    sweep,
    state: async () => summaryOf((await current())?.record),
  };
};

export { createEnrollmentMerge };
