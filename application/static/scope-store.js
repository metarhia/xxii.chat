import { fail } from './canonical.js';
import { assign, isDelta, latestTime } from './globalstorage.js';
import { randomId } from './ids.js';
import { can } from './permissions.js';
import { createLog, drain, ingest } from './protected-log.js';
import { digestOf, sealOperation } from './protected-operation.js';
import { orderEntries, reconcile, rebuild, releaseLog } from './revocation.js';
import { candidatesOf } from './quarantine.js';
import { TYPE as RECOVERY, unwrapRecovery } from './recovery-apply.js';
import { prepareReapply, validateRecovery } from './recovery-apply.js';
import { inspectCandidate, discardCandidate } from './recovery-apply.js';
import { completeReapply } from './recovery-apply.js';
import { describeDelta, rewriteDelta } from './scope-recovery.js';
import { createOutbox } from './outbox.js';
import { createJournal } from './protected-journal.js';
import { createSnapshot, verifySnapshot } from './personal-snapshot.js';
import { openOperation, readOperation } from './protected-operation.js';
import { createCounter, createWriter } from './protected-storage.js';
import { parseScope, participantsOf } from './scopes.js';
import { FILE_TYPE, ENTITY, checkFileDelta } from './file-operation.js';
import { protectedNamespace, protectedPage } from './protected-records.js';
import { findProductRecord, productId } from './storage-schema.js';
import { isHashObject } from './metautil.js';

const SOURCE = 'server';
const ORIGIN = 'protected';
const TYPE = 'delta';
const MAX_NAME = 128;
const MAX_LISTENERS = 64;
const MAX_ITEMS = 100;
const DELTA_NAMES = 'data,entity,id,target';

const decoder = new TextDecoder('utf-8', { fatal: true });
const encoder = new TextEncoder();

const deltaId = (opId) => `p-${opId}`;

const isName = (value) =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_NAME;

const parseDelta = (plaintext) => {
  let delta = null;
  try {
    delta = JSON.parse(decoder.decode(plaintext));
  } catch {
    return null;
  }
  if (!isHashObject(delta)) return null;
  const { id, entity, target, data } = delta;
  const isShape = Object.keys(delta).sort().join() === DELTA_NAMES;
  const isNames = isName(id) && isName(entity) && isName(target);
  return isShape && isNames && isDelta(data) ? delta : null;
};

const innerOf = (validate) => async (input) => {
  const { plaintext, header, sender } = input;
  const delta = parseDelta(plaintext);
  if (delta === null) return 'shape';
  if (delta.id !== deltaId(header.opId)) return 'id';
  if (header.type === FILE_TYPE) return checkFileDelta({ delta });
  if (delta.entity === ENTITY) return 'entity';
  return validate({ delta, header, sender });
};

const checkerOf = (inner, types) => async (input) => {
  if (!types.includes(input.header.type)) return 'type';
  if (input.header.type === RECOVERY) {
    return validateRecovery(input, { validateInner: inner });
  }
  return inner(input);
};

const deltaOfOpened = (opened) => {
  if (opened.header.type !== RECOVERY) return parseDelta(opened.plaintext);
  return parseDelta(unwrapRecovery(opened).inner);
};

const createScopeStore = (options) => {
  const { scope, userId, deviceId, signPrivate, storage } = options;
  const { keyring, state, members, validate } = options;
  const { now = Date.now, limits, capability = 'write-personal' } = options;
  const { types = [TYPE], closing = [], onApplied = () => {} } = options;
  const { certified = () => false, vault = null } = options;
  const inner = innerOf(validate);
  const check = checkerOf(inner, types);
  const parsed = parseScope(scope);
  const direct = parsed.class === 'direct';
  const { validateHistory = validate, restoreHistory = async () => {} } =
    options;
  const listeners = new Set();
  const changes = new Map();
  let changeOrigin = '';
  let rebuilding = false;
  let log = null;
  let durableCursors = new Map();
  let outbox = null;
  let counter = null;
  let journal = null;
  let held = null;
  let heldKeys = null;
  const closed = new Set();
  let clock = 0;
  let queue = Promise.resolve();
  let isOpen = false;
  let namespace = '';
  const blocked = new Map();

  const readTarget = async (target, entity) => {
    const record = await findProductRecord(storage, target, {
      entity,
      scope: namespace,
    });
    return record?.data ?? null;
  };

  const projectPage = (entity, after, limit) =>
    protectedPage(storage, namespace, entity, after, limit);

  const resolve =
    options.resolve ?? (async (id) => (id === userId ? members() : null));

  const recoveryContext = () => ({
    resolve,
    keyring,
    validate: check,
    local: { userId, deviceId },
  });

  const context = () => ({ ...recoveryContext(), certified });

  const track = (delta) => {
    const time = latestTime(delta.data);
    if (time > clock) clock = time;
  };

  const join = async (deltas) => {
    for (const delta of deltas) {
      const { entity, target, data } = delta;
      if (Object.hasOwn(data, 'externalId')) fail('personal/shape');
      const id = await productId(entity, namespace, target);
      const previous = await storage.readRecord(id);
      const stamp = { time: 0, replica: 'xxii' };
      const fields = { ...data, ...assign({ externalId: target }, stamp) };
      const options = { entity, scope: namespace, sync: 'local' };
      const revision = await storage.joinDelta(id, fields, options);
      track(delta);
      if (revision === previous?.revision) continue;
      if (entity === 'blocked-contacts') {
        blocked.set(target, await readTarget(target, entity));
      }
      if (rebuilding) continue;
      changeOrigin = ORIGIN;
      changes.set(id, { entity, id: target });
    }
  };

  const apply = async (opened, text, recordEvidence = true) => {
    const delta = deltaOfOpened(opened);
    if (recordEvidence) await journal.append([text]);
    await join([delta]);
    onApplied({ delta, header: opened.header, text });
  };

  const publishChanges = (reset = false) => {
    const records = [...changes.values()];
    changes.clear();
    const entities = [...new Set(records.map(({ entity }) => entity))];
    const targets = records.map(({ id }) => id);
    const event = { entities, targets, origin: changeOrigin };
    if (direct) event.records = records;
    if (reset) Object.assign(event, { reset, rebuilding });
    for (const listener of listeners) listener(event);
  };

  const persist = createWriter(async () => {
    const snapshot = log.export();
    await state.write('log', { log: snapshot, clock });
    durableCursors = new Map(
      snapshot.cursors.map(({ source, done }) => [source, done]),
    );
    if (!rebuilding && changes.size > 0) publishChanges();
  });

  const flushOutbox = createWriter(() =>
    state.write('outbox', outbox.export()),
  );

  const serial = (task) => {
    const next = queue.then(task, task);
    queue = next.catch(() => {});
    return next;
  };

  const needsOpen = () => {
    if (!isOpen) fail('personal/closed');
    if (rebuilding) fail('personal/rebuilding');
  };

  const textKeyOf = (text) => {
    const { header } = readOperation(text);
    return `${header.deviceId}/${header.opId}`;
  };

  const holdRevoked = async () => {
    if (vault === null) return 0;
    const snapshot = log.export();
    const kept = new Set();
    for (const item of candidatesOf(snapshot)) {
      const added = await vault.quarantine.addText(item);
      if (
        ['added', 'duplicate', 'discarded', 'reapplied'].includes(added.status)
      ) {
        kept.add(added.id);
      }
    }
    if (kept.size === 0) return 0;
    const entries = snapshot.entries.map((entry) =>
      kept.has(entry.key) ? { ...entry, text: null } : entry,
    );
    await vault.save();
    log = createLog({ limits, snapshot: { ...snapshot, entries } });
    return kept.size;
  };

  const journalTexts = async () => {
    const texts = new Map();
    let at = journal.horizon();
    while (at < journal.count()) {
      const page = await journal.read(at, 128);
      if (page.items.length === 0) break;
      for (const text of page.items) {
        if (text !== '') texts.set(textKeyOf(text), text);
      }
      at = page.from + page.items.length;
    }
    return texts;
  };

  const mergeOnly = (opened) => join([deltaOfOpened(opened)]);

  const rebuildProjection = async () => {
    const entries = log.export().entries;
    const kept = entries.filter((entry) => entry.status === 'applied');
    const digests = new Map(kept.map((entry) => [entry.key, entry.digest]));
    const texts = await journalTexts();
    const order = direct
      ? [...texts.keys()].filter((key) => digests.has(key))
      : orderEntries(kept);
    if (order.length !== kept.length) fail('personal/rebuild');
    const plan = { order, dropped: [], digests, needed: true };
    blocked.clear();
    for (const entity of Object.keys(storage.schema.entities)) {
      for (;;) {
        const page = await storage.query({
          entity,
          scope: namespace,
          limit: 32,
        });
        if (page.items.length === 0) {
          if (page.truncated) fail('personal/query-incomplete');
          break;
        }
        for (const { id, revision } of page.items) {
          const removed = await storage.evict(id, {
            entity,
            scope: namespace,
            revision,
          });
          if (removed === false) fail('personal/rebuild');
        }
      }
    }
    clock = 0;
    const source = (key) => texts.get(key) ?? null;
    const checkHistory = checkerOf(innerOf(validateHistory), types);
    const done = await rebuild({
      plan,
      source,
      context: { ...context(), validate: checkHistory },
      apply: mergeOnly,
    });
    if (!done.complete) fail('personal/rebuild');
    return done;
  };

  const finishRebuild = async (marker) => {
    rebuilding = true;
    if (marker.log) log = createLog({ limits, snapshot: marker.log });
    await restoreHistory(marker.history);
    await rebuildProjection();
    await persist();
    if (Array.isArray(marker.dropped)) {
      const lost = new Set(marker.dropped);
      await journal.redact((text) => lost.has(textKeyOf(text)));
    }
    await state.drop('rebuild');
    rebuilding = false;
    publishChanges(true);
  };

  const reviewed = async () => {
    if (!direct) {
      const status = await (await members()).status();
      return { state: status.state };
    }
    const memberships = new Map();
    for (const author of participantsOf(parsed)) {
      const membership = await resolve(author);
      if (!membership) return null;
      const status = await membership.status();
      if (status.conflict) return null;
      memberships.set(author, status.state);
    }
    const hasRevoked = [...memberships.values()].some(
      (one) => one.revoked.size > 0,
    );
    if (!hasRevoked) return null;
    return { memberships };
  };

  const reconcileLog = (history) =>
    serial(async () => {
      needsOpen();
      const current = await reviewed();
      if (current === null) return { moved: 0, rebuilt: false, missing: 0 };
      const texts = await journalTexts();
      const found = await reconcile({
        ...current,
        snapshot: log.export(),
        scope,
        userId,
        certified,
        texts,
      });
      const { plan, verdict } = found;
      if (!plan.needed) return { moved: 0, rebuilt: false, missing: 0 };
      const missing = plan.order.filter((key) => !texts.has(key));
      if (missing.length > 0) {
        return { moved: 0, rebuilt: false, missing: missing.length };
      }
      rebuilding = true;
      log = createLog({ limits, snapshot: found.snapshot });
      const held = await holdRevoked();
      const marker = { log: log.export(), dropped: plan.dropped, history };
      await state.write('rebuild', marker);
      publishChanges(true);
      await finishRebuild(marker);
      return {
        moved: plan.dropped.length,
        rebuilt: true,
        held,
        missing: 0,
        verdict,
      };
    });

  const releaseHeld = () =>
    serial(async () => {
      needsOpen();
      if (vault === null) return { released: 0, applied: 0 };
      const metas = vault.quarantine.list({ scope });
      const texts = new Map();
      for (const { id } of metas) texts.set(id, vault.quarantine.take(id));
      const done = await releaseLog({
        snapshot: log.export(),
        scope,
        userId,
        certified,
        texts,
        direct,
      });
      if (done.released.length === 0) return { released: 0, applied: 0 };
      log = createLog({ limits, snapshot: done.snapshot });
      const drained = await drain({ log, context: context(), apply });
      await persist();
      let released = 0;
      for (const result of drained.results) {
        if (result.status !== 'applied' || !texts.has(result.key)) continue;
        vault.quarantine.release(result.key);
        texts.delete(result.key);
        released++;
      }
      if (released > 0) await vault.save();
      return { released, applied: drained.applied.length };
    });

  const heldList = () =>
    vault === null ? [] : vault.quarantine.list({ scope });

  const recover = async () => {
    const exact = new Set();
    const replay = (opened, text) => apply(opened, text, false);
    let at = journal.horizon();
    while (at < journal.count()) {
      const page = await journal.read(at, 128);
      if (page.items.length === 0) break;
      for (const text of page.items) {
        if (text === '') continue;
        const { header } = readOperation(text);
        if (header.deviceId === deviceId) exact.add(header.opId);
        if (log.has(header.opId)) continue;
        await ingest({ log, text, context: context(), apply: replay });
      }
      at = page.from + page.items.length;
    }
    for (const { opId, text } of outbox.export().entries) {
      if (log.has(opId) || exact.has(opId)) continue;
      await ingest({ log, text, context: context(), apply });
    }
  };

  let incomplete = false;

  const stamp = () => {
    const time = Math.max(Date.now(), clock + 1);
    clock = time;
    return { time, replica: storage.replica };
  };

  const authorize = async () => {
    const store = await members();
    const { state: current } = await store.status();
    const entry = current.devices.get(deviceId);
    if (entry === undefined) fail('personal/not-member');
    const target = parseScope(scope);
    if (!can(current, deviceId, capability, target)) {
      fail('personal/denied');
    }
    return { current, entry };
  };

  const senderOf = ({ current, entry }, header) => ({
    userId,
    deviceId,
    perms: entry.perms.slice(),
    state: current,
    head: header.membershipHead,
    currentHead: current.head,
    stale: false,
    revokedAfter: false,
    conflict: null,
  });

  const draftOf = (mutation, fallback = false) => {
    const { entity, target, fields, opField } = mutation ?? {};
    const isShape = isName(entity) && isName(target) && isHashObject(fields);
    if (!isShape) fail('personal/shape');
    const opId = randomId();
    const named = isName(opField) ? { ...fields, [opField]: opId } : fields;
    const position = fallback ? { time: 0, replica: storage.replica } : stamp();
    const data = assign(named, position);
    if (Object.keys(data).length === 0) fail('personal/empty');
    const delta = { id: deltaId(opId), entity, target, data };
    return { opId, delta, plaintext: encoder.encode(JSON.stringify(delta)) };
  };

  const write = (mutation, type, missing) =>
    serial(async () => {
      if (!types.includes(type)) fail('personal/type');
      needsOpen();
      const allowed = await authorize();
      if (missing?.confirm) await missing.confirm();
      if (incomplete) {
        await recover();
        incomplete = false;
      }
      let input = mutation;
      if (missing) {
        const { entity, target, fields } = mutation;
        const existing = await readTarget(target, entity);
        if (
          missing.wholeRecord &&
          existing !== null &&
          existing !== undefined
        ) {
          return { state: 'unchanged' };
        }
        const current = existing ?? {};
        const entries = Object.entries(fields).filter(
          ([field]) => !Object.hasOwn(current, field),
        );
        if (entries.length === 0) return { state: 'unchanged' };
        input = { entity, target, fields: Object.fromEntries(entries) };
      }
      const { opId, delta, plaintext } = draftOf(input, Boolean(missing));
      const ref = keyring.latest(scope, userId);
      if (ref === null) fail('personal/no-key');
      const ctr = await counter.next();
      const sealed = await sealOperation({
        keyring,
        scope,
        state: allowed.current,
        deviceId,
        signPrivate,
        type,
        plaintext,
        ctr,
        opId,
        ref,
        deps: input.deps,
      });
      if (log.missing(sealed.header).length > 0) fail('log/deps');
      const verdict = await check({
        plaintext,
        header: sealed.header,
        sender: senderOf(allowed, sealed.header),
      });
      if (verdict !== true) fail('personal/invalid');
      if (missing?.confirm) await missing.confirm();
      outbox.enqueue({ opId, scope, text: sealed.text });
      incomplete = true;
      if (closing.includes(type)) closed.add(opId);
      await flushOutbox();
      log.offer(sealed.header, sealed.digest);
      await journal.append([sealed.text]);
      await join([delta]);
      log.settle(sealed.header, sealed.digest, { status: 'applied' });
      await persist();
      incomplete = false;
      return { opId, ctr, state: 'committed' };
    });

  const commit = (mutation, type = TYPE) => write(mutation, type, null);
  const fillMissing = (mutation, options = {}) =>
    write(mutation, TYPE, options);

  const needsVault = () => {
    if (vault === null) fail('quarantine/none');
  };

  const inspectHeld = (id) =>
    serial(async () => {
      needsOpen();
      needsVault();
      const found = await inspectCandidate({
        quarantine: vault.quarantine,
        id,
        context: recoveryContext(),
        describe: describeDelta,
      });
      if (!found.ok) return found;
      const view = { ...found };
      delete view.plaintext;
      return view;
    });

  const discardHeld = (id) =>
    serial(async () => {
      needsOpen();
      needsVault();
      const meta = discardCandidate({ quarantine: vault.quarantine, id });
      await vault.save();
      return meta;
    });

  const reapplyHeld = (id, confirm = {}) =>
    serial(async () => {
      needsOpen();
      needsVault();
      const allowed = await authorize();
      const quarantine = vault.quarantine;
      const prepared = await prepareReapply({
        quarantine,
        id,
        context: recoveryContext(),
        describe: describeDelta,
        rewrite: rewriteDelta(stamp),
        validateInner: inner,
        state: allowed.current,
        actor: { deviceId, signPrivate },
        keyring,
        ctr: await counter.next(),
        confirm,
      }).catch((error) => ({
        ok: false,
        code: error.code ?? 'recovery/error',
      }));
      if (!prepared.ok) return prepared;
      await vault.save();
      const { opId, text } = prepared;
      const done = await ingest({ log, text, context: context(), apply });
      const { status, code } = done.result;
      if (status !== 'applied' && done.result.duplicate !== true) {
        return { ok: false, code: code ?? `recovery/${status}` };
      }
      if (outbox.get(opId) === null) outbox.enqueue({ opId, scope, text });
      await flushOutbox();
      completeReapply({ quarantine, id });
      await vault.save();
      await persist();
      return { ok: true, opId };
    });

  const receive = (items, source = SOURCE) =>
    serial(async () => {
      needsOpen();
      const results = [];
      for (const { text, position } of items) {
        if (text === '') {
          log.mark(source, position);
          results.push({ key: null, status: 'rejected', code: 'op/blank' });
          continue;
        }
        const done = await ingest({
          log,
          text,
          context: context(),
          apply,
          source,
          position,
        });
        results.push(done.result);
      }
      await holdRevoked();
      await persist();
      return results;
    });

  const retry = (wait) =>
    serial(async () => {
      needsOpen();
      if (wait !== undefined) log.wake(wait);
      const done = await drain({ log, context: context(), apply });
      await holdRevoked();
      await persist();
      return done.results;
    });

  const snapshotContext = () => ({
    ...recoveryContext(),
    validate: async () => true,
    certified: () => false,
  });

  const keysOf = (ops) => new Set(ops.map((item) => `${item[0]}/${item[1]}`));

  const keysOfHeld = async () => {
    if (heldKeys !== null) return heldKeys;
    const verified = await verifySnapshot({
      texts: held.texts,
      context: snapshotContext(),
      scope,
      userId,
    });
    heldKeys = keysOf(verified.ops);
    return heldKeys;
  };

  const snapshotDeltas = async (ops) => {
    const wanted = new Map(
      ops.map((item) => [`${item.deviceId}/${item.opId}`, item.digest]),
    );
    const available = new Map();
    if (held !== null) {
      const previous = await verifySnapshot({
        texts: held.texts,
        context: snapshotContext(),
        scope,
        userId,
      });
      const pending = new Set(
        previous.ops
          .filter(
            ([device, op, digest]) => wanted.get(`${device}/${op}`) === digest,
          )
          .map(([, op]) => deltaId(op)),
      );
      for (const delta of previous.deltas) {
        if (pending.has(delta.id)) available.set(delta.id, delta);
      }
    }
    for (const [key, text] of await journalTexts()) {
      if (!wanted.has(key)) continue;
      const opened = await openOperation({
        ...context(),
        validate: checkerOf(innerOf(validateHistory), types),
        text,
      });
      const digest = await digestOf(text);
      if (!opened.ok || digest !== wanted.get(key)) {
        fail('snapshot/evidence');
      }
      const delta = deltaOfOpened(opened);
      if (delta) available.set(delta.id, delta);
    }
    return [...available.values()];
  };

  const certify = async () => {
    const allowed = await authorize();
    const ref = keyring.latest(scope, userId);
    if (ref === null) fail('personal/no-key');
    const ops = log
      .export()
      .entries.filter((entry) => entry.status === 'applied');
    const made = await createSnapshot({
      scope,
      state: allowed.current,
      deviceId,
      signPrivate,
      keyring,
      ref,
      ctr: () => counter.next(),
      ops,
      deltas: await snapshotDeltas(ops),
      covered: journal.count(),
    });
    const texts = made.texts;
    const next = { texts, covered: made.manifest.covered, count: ops.length };
    await state.write('snapshot', { ...next, own: true });
    held = { ...next, own: true };
    heldKeys = keysOf(made.entries);
    return { opId: made.opId, count: ops.length, parts: texts.length - 1 };
  };

  const snapshot = () =>
    serial(async () => {
      needsOpen();
      return certify();
    });

  const finishSnapshot = async (texts, source) => {
    const verified = await verifySnapshot({
      texts,
      context: snapshotContext(),
      scope,
      userId,
    });
    const { header, sender, manifest } = verified;
    for (const delta of verified.deltas) {
      const verdict = await validate({ delta, header, sender });
      if (verdict !== true) fail('snapshot/invalid');
    }
    const merged = verified.deltas.filter((delta) => {
      const opId = delta.id.slice(2);
      return !log.has(opId);
    });
    await state.write('incoming-snapshot', { texts, source });
    await join(merged);
    const adopted = log.adopt(
      verified.ops.map(([deviceId, opId, digest]) => ({
        deviceId,
        opId,
        digest,
      })),
    );
    if (source !== undefined) log.advance(source, manifest.covered);
    if (adopted > 0) await journal.reset(journal.count() + adopted);
    held = { texts, covered: manifest.covered, count: manifest.count };
    heldKeys = keysOf(verified.ops);
    await state.write('snapshot', held);
    const done = await drain({ log, context: context(), apply });
    if (adopted > 0) await certify().catch(() => {});
    await persist();
    await state.drop('incoming-snapshot');
    return {
      adopted,
      covered: manifest.covered,
      resolved: done.results.length,
    };
  };

  const open = async () => {
    namespace = await protectedNamespace(userId, scope);
    const stored = await state.read('log');
    log = createLog({ limits, snapshot: stored?.log });
    durableCursors = new Map(
      (stored?.log?.cursors ?? []).map(({ source, done }) => [source, done]),
    );
    const saved = await state.read('outbox');
    const snapshot = saved ?? undefined;
    const relayAfterApply = direct;
    outbox = createOutbox({ now, snapshot, relayAfterApply });
    for (const entry of outbox.export().entries) {
      const { header } = readOperation(entry.text);
      if (closing.includes(header.type)) closed.add(entry.opId);
    }
    counter = await createCounter(state);
    journal = await createJournal(state);
    held = await state.read('snapshot');
    const marker = await state.read('rebuild');
    rebuilding = marker !== null;
    clock = stored?.clock ?? 0;
    if (!direct && marker === null) {
      let after;
      do {
        const { items, next } = await projectPage(
          'blocked-contacts',
          after,
          32,
        );
        for (const { id, value } of items) blocked.set(id, value);
        after = next ?? undefined;
      } while (after !== undefined);
    }
    isOpen = true;
    await serial(async () => {
      if (marker !== null) await finishRebuild(marker);
      await recover();
      const incoming = await state.read('incoming-snapshot');
      if (incoming !== null) {
        await finishSnapshot(incoming.texts, incoming.source);
      }
      await holdRevoked();
      await persist();
    });
  };

  const importSnapshot = (texts, source) =>
    serial(async () => {
      needsOpen();
      return finishSnapshot(texts, source);
    });

  const compact = () =>
    serial(async () => {
      needsOpen();
      if (held === null || held.own !== true) fail('snapshot/none');
      const known = await keysOfHeld();
      let at = journal.horizon();
      while (at < held.covered) {
        const page = await journal.read(at, 128);
        if (page.items.length === 0) break;
        for (const text of page.items) {
          if (at >= held.covered) break;
          const { header } = readOperation(text);
          if (!known.has(`${header.deviceId}/${header.opId}`)) {
            fail('snapshot/uncovered');
          }
          at++;
        }
      }
      const horizon = await journal.compact(held.covered);
      return { horizon, count: journal.count() };
    });

  const snapshotInfo = () =>
    held === null
      ? null
      : { count: held.count, covered: held.covered, parts: held.texts.length };

  const snapshotText = (index) => {
    const isIndex = Number.isSafeInteger(index) && index >= 0;
    if (held === null || !isIndex || index >= held.texts.length) return null;
    return { text: held.texts[index], total: held.texts.length };
  };

  const query = async ({
    entity,
    target,
    targets,
    limit = 256,
    after,
  } = {}) => {
    needsOpen();
    if (targets !== undefined) {
      const valid = Array.isArray(targets) && targets.length <= 256;
      if (!valid || !targets.every(isName)) fail('personal/shape');
      const items = [];
      for (const id of targets) {
        items.push({ id, value: await readTarget(id, entity) });
      }
      needsOpen();
      return { items, next: null };
    }
    if (isName(target)) {
      const value = await readTarget(target, entity);
      needsOpen();
      return { items: [{ id: target, value }], next: null };
    }
    if (!isName(entity)) fail('personal/shape');
    if (after !== undefined && !isName(after)) fail('personal/cursor');
    const count = Math.min(Math.max(1, limit), MAX_ITEMS);
    const result = await projectPage(entity, after, count);
    needsOpen();
    return result;
  };

  const subscribe = (listener) => {
    if (listeners.size >= MAX_LISTENERS) fail('personal/listeners');
    listeners.add(listener);
    return () => listeners.delete(listener);
  };

  const flushed =
    (change) =>
    (...args) => {
      const result = change(...args);
      flushOutbox().catch(() => {});
      return result;
    };

  const outboxApi = {
    due: (limit, relay) => outbox.due(limit, relay),
    nextDue: (relay) => outbox.nextDue(relay),
    list: () => outbox.list(),
    counts: () => outbox.counts(),
    get: (opId) => outbox.get(opId),
    attempt: flushed((opId) => outbox.attempt(opId)),
    relayed: flushed((opId, target) => {
      const view = outbox.relayed(opId, target);
      return closed.delete(opId) ? outbox.remoteApplied(opId, 'relay') : view;
    }),
    applied: flushed((opId, device) => outbox.remoteApplied(opId, device)),
    quarantined: flushed((opId, device, code) =>
      outbox.remoteQuarantined(opId, device, code),
    ),
    prune: flushed(() => outbox.prune()),
    flush: () => flushOutbox(),
  };

  const close = async () => {
    if (!isOpen) return;
    isOpen = false;
    listeners.clear();
    await queue;
    await flushOutbox();
    await persist();
  };

  return {
    scope,
    userId,
    deviceId,
    open,
    close,
    commit,
    fillMissing,
    receive,
    retry,
    reconcile: reconcileLog,
    release: releaseHeld,
    held: heldList,
    inspect: inspectHeld,
    discard: discardHeld,
    reapply: reapplyHeld,
    query,
    cachedBlock: (target) => blocked.get(target) ?? null,
    subscribe,
    outbox: outboxApi,
    snapshot,
    importSnapshot,
    compact,
    snapshotInfo,
    snapshotText,
    cursor: (source = SOURCE) => durableCursors.get(source) ?? 0,
    serve: async (after, limit) => {
      needsOpen();
      const current = log;
      const page = await journal.read(after, limit);
      needsOpen();
      if (log !== current) fail('personal/changed');
      return page;
    },
    journal: () => ({ count: journal.count(), horizon: journal.horizon() }),
    find: (opIds) => log.find(opIds),
    applied: () =>
      log
        .export()
        .entries.filter((entry) => entry.status === 'applied')
        .map(({ deviceId, opId, digest }) => ({ deviceId, opId, digest })),
    stats: () => ({ ...log.stats(), outbox: outbox.counts() }),
    evidence: () => log.evidence(),
    isOpen: () => isOpen && !rebuilding,
  };
};

export { SOURCE, ORIGIN, TYPE, deltaId, parseDelta, createScopeStore };
