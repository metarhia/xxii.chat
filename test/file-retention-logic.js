'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const STATIC = '../application/static/';
const DAY = 24 * 60 * 60 * 1000;
const NOW = 400 * DAY;

const load = async () => ({
  retention: await import(STATIC + 'file-retention.js'),
  manifests: await import(STATIC + 'file-manifest.js'),
  keyring: await import(STATIC + 'keyring.js'),
  scopes: await import(STATIC + 'scopes.js'),
  chunks: await import(STATIC + 'file-chunks.js'),
});

const id = (name) => name.padEnd(64, '0');
const entry = (manifestId, fileId, rev, chunks, extra = {}) => ({
  manifestId: id(manifestId),
  fileId,
  rev,
  state: 'final',
  parent: null,
  at: NOW - 100 * DAY,
  chunks: chunks.map(id),
  ...extra,
});
const tomb = (manifestId, fileId, rev, parent) =>
  entry(manifestId, fileId, rev, [], {
    state: 'deleted',
    parent: id(parent),
  });
const blobs = (names, size = 10, extra = {}) =>
  new Map(names.map((name) => [id(name), { size, ...extra }]));
const server = (names, extra = {}) => ({
  id: 'server',
  persistent: true,
  authorized: true,
  blobs: new Set(names.map(id)),
  ...extra,
});

const FILE_A = 'A'.repeat(22);
const FILE_B = 'B'.repeat(22);

test('the active revision is the highest, a tombstone wins ties', async () => {
  const { retention } = await load();
  const v0 = entry('m0', FILE_A, 0, ['c0']);
  const v1 = entry('m1', FILE_A, 1, ['c1']);
  const gone = tomb('m2', FILE_A, 1, 'm0');
  const pick = (list, expired) =>
    retention.activeOf(list, expired).get(FILE_A).manifestId;
  assert.equal(pick([v0, v1]), id('m1'));
  assert.equal(pick([v1, v0]), id('m1'));
  assert.equal(pick([v1, gone]), id('m2'));
  assert.equal(pick([gone, v1]), id('m2'));
  const edit = entry('m3', FILE_A, 2, ['c3']);
  assert.equal(pick([v1, gone, edit]), id('m3'));
  const twin = entry('m0', FILE_A, 1, ['c9']);
  assert.equal(pick([v1, twin]), id('m0'));
  assert.equal(pick([v1, gone], new Set([id('m2')])), id('m1'));
});

test('live blobs are active manifests, their chunks and holds', async () => {
  const { retention } = await load();
  const old = entry('m0', FILE_A, 0, ['c0', 'c1']);
  const now = entry('m1', FILE_A, 1, ['c1', 'c2']);
  const other = entry('m2', FILE_B, 0, ['d0']);
  const entries = [old, now, other];
  const live = (holds) => retention.liveOf({ entries, holds, now: NOW });
  const base = live([]);
  const names = ['m1', 'c1', 'c2', 'm2', 'd0'].map(id);
  assert.deepEqual([...base].sort(), names.sort());
  assert.equal(base.has(id('c0')), false);
  assert.equal(base.has(id('m0')), false);
  const recovery = { id: 'r', kind: 'recovery', manifests: [id('m0')] };
  assert.equal(live([recovery]).has(id('c0')), true);
  assert.equal(live([recovery]).has(id('m0')), true);
  const loose = { id: 'b', kind: 'backup', blobs: [id('zz')], until: NOW + 1 };
  assert.equal(live([loose]).has(id('zz')), true);
  const lapsed = { ...recovery, until: NOW - 1 };
  assert.equal(live([lapsed]).has(id('c0')), false);
  const forever = { ...recovery, until: null };
  assert.equal(live([forever]).has(id('c0')), true);
  const unknown = { id: 'x', manifests: [id('mx')] };
  assert.equal(live([unknown]).has(id('mx')), true);
});

test('eviction never drops the only authorized persistent copy', async () => {
  const { retention } = await load();
  const file = entry('m1', FILE_A, 0, ['c0', 'c1', 'c2']);
  const local = blobs(['m1', 'c0', 'c1', 'c2'], 10);
  const options = { local, entries: [file], self: 'me', now: NOW, need: 20 };
  const alone = retention.planEviction({ ...options, holders: [] });
  assert.deepEqual(alone.evict, []);
  assert.equal(alone.enough, false);
  assert.equal(alone.refused.length, 4);
  assert.ok(alone.refused.every((r) => r.reason === 'only-copy'));
  const holders = [server(['c0', 'c1', 'm1'])];
  const some = retention.planEviction({ ...options, holders });
  assert.equal(some.enough, true);
  assert.equal(some.freed, 20);
  assert.equal(some.evict.includes(id('c2')), false);
  assert.deepEqual(some.evict, [id('c0'), id('c1')]);
  const more = retention.planEviction({ ...options, holders, need: 40 });
  assert.equal(more.enough, false);
  assert.deepEqual(more.refused, [{ id: id('c2'), reason: 'only-copy' }]);
  const explicit = retention.planEviction({
    ...options,
    holders: [],
    explicit: true,
  });
  assert.equal(explicit.enough, true);
  assert.equal(explicit.warnings.length, 2);
});

test('copies count only when persistent, authorized and held', async () => {
  const { retention } = await load();
  const file = entry('m1', FILE_A, 0, ['c0']);
  const local = blobs(['c0']);
  const base = { local, entries: [file], self: 'me', now: NOW, need: 1 };
  const plan = (holder) =>
    retention.planEviction({ ...base, holders: [holder] }).evict.length;
  assert.equal(plan(server(['c0'])), 1);
  assert.equal(plan(server(['c0'], { persistent: false })), 0);
  assert.equal(plan(server(['c0'], { authorized: false })), 0);
  assert.equal(plan(server([])), 0);
  assert.equal(plan(server(['c0'], { id: 'me' })), 0);
  const lazy = { ...server([]), blobs: undefined, has: (x) => x === id('c0') };
  assert.equal(plan(lazy), 1);
});

test('eviction takes garbage first, then least recently used', async () => {
  const { retention } = await load();
  const file = entry('m1', FILE_A, 1, ['c1', 'c2', 'c3']);
  const local = new Map([
    [id('old'), { size: 5, used: 1 }],
    [id('c1'), { size: 5, used: 50 }],
    [id('c2'), { size: 5, used: 10 }],
    [id('c3'), { size: 5, used: 20, pinned: true }],
  ]);
  const holders = [server(['c1', 'c2', 'c3'])];
  const options = { local, entries: [file], holders, self: 'me', now: NOW };
  const plan = retention.planEviction({ ...options, need: 10 });
  assert.deepEqual(plan.evict, [id('old'), id('c2')]);
  assert.deepEqual(plan.refused, [{ id: id('c3'), reason: 'pinned' }]);
  const all = retention.planEviction({ ...options, need: 100 });
  assert.equal(all.enough, false);
  assert.equal(all.evict.length, 3);
  const nothing = retention.planEviction({ ...options, need: 0 });
  assert.deepEqual(nothing.evict, []);
  assert.throws(() => retention.planEviction({ ...options, need: -1 }), {
    code: 'retention/need',
  });
});

test('local eviction leaves the file shared and active', async () => {
  const { retention } = await load();
  const file = entry('m1', FILE_A, 0, ['c0']);
  const local = blobs(['m1', 'c0']);
  const holders = [server(['m1', 'c0'])];
  const options = { local, entries: [file], holders, self: 'me', now: NOW };
  const plan = retention.planEviction({ ...options, need: 1000 });
  assert.equal(plan.evict.length, 2);
  const active = retention.activeOf([file]);
  assert.equal(active.get(FILE_A).state, 'final');
  const done = retention.completeness([file], (x) => !plan.evict.includes(x));
  assert.deepEqual(done.incomplete, [FILE_A]);
  assert.equal(done.complete, 0);
});

test('shared deletion tombstones a file and frees chunks later', async () => {
  const { retention } = await load();
  const file = entry('m1', FILE_A, 3, ['c0', 'c1']);
  const keep = entry('m9', FILE_B, 0, ['d0']);
  const plan = retention.planDelete([file, keep], FILE_A);
  assert.deepEqual(plan, {
    fileId: FILE_A,
    rev: 4,
    parent: id('m1'),
    state: 'deleted',
  });
  assert.throws(() => retention.planDelete([file], 'C'.repeat(22)), {
    code: 'retention/unknown-file',
  });
  const stone = tomb('m2', FILE_A, 4, 'm1');
  assert.throws(() => retention.planDelete([file, stone], FILE_A), {
    code: 'retention/already-deleted',
  });
  const entries = [file, stone, keep];
  const stored = new Map([
    [id('m1'), { at: NOW - 2 * DAY }],
    [id('c0'), { at: NOW - 2 * DAY }],
    [id('c1'), { at: NOW - 30 * DAY }],
    [id('m2'), { at: NOW - 2 * DAY }],
    [id('d0'), { at: NOW - 90 * DAY }],
  ]);
  const early = retention.planCollect({ stored, entries, now: NOW });
  assert.deepEqual(early.remove, [id('c1')]);
  assert.deepEqual(early.kept, { live: 2, young: 2 });
  const later = retention.planCollect({ stored, entries, now: NOW + 8 * DAY });
  assert.deepEqual(later.remove.sort(), [id('c0'), id('c1'), id('m1')].sort());
  const backup = {
    id: 'b',
    kind: 'backup',
    manifests: [id('m1')],
    until: NOW + 10 * DAY,
  };
  const held = retention.planCollect({
    stored,
    entries,
    holds: [backup],
    now: NOW + 8 * DAY,
  });
  assert.deepEqual(held.remove, []);
  const expired = retention.planCollect({
    stored,
    entries,
    holds: [backup],
    now: NOW + 11 * DAY,
  });
  assert.equal(expired.remove.length, 3);
});

test('collection waits for staged and pinned blobs', async () => {
  const { retention } = await load();
  const file = entry('m1', FILE_A, 0, ['c0']);
  const stored = new Map([
    [id('c0'), { at: 0 }],
    [id('m1'), { at: 0 }],
    [id('s1'), { at: NOW - DAY / 2, staged: true }],
    [id('s2'), { at: NOW - 2 * DAY, staged: true }],
    [id('p1'), { at: 0, pinned: true }],
    [id('x1'), { at: 0 }],
  ]);
  const plan = retention.planCollect({ stored, entries: [file], now: NOW });
  assert.deepEqual(plan.remove.sort(), [id('s2'), id('x1')].sort());
  const custom = retention.planCollect({
    stored,
    entries: [file],
    now: NOW,
    grace: 2 * NOW,
  });
  assert.deepEqual(custom.remove, [id('s2')]);
});

test('a tombstone stays until devices acknowledge or go stale', async () => {
  const { retention } = await load();
  const stone = { ...tomb('m2', FILE_A, 1, 'm1'), at: NOW - 40 * DAY };
  const device = (name, acked, lastSeen) => ({
    id: name,
    acked: new Set(acked.map(id)),
    lastSeen,
  });
  const status = (devices, extra = {}) =>
    retention.tombstoneStatus({ entry: stone, devices, now: NOW, ...extra });
  const fresh = [device('a', ['m2'], NOW), device('b', ['m2'], NOW)];
  assert.equal(status(fresh).ready, true);
  const lagging = [...fresh, device('c', [], NOW - 5 * DAY)];
  const waiting = status(lagging);
  assert.equal(waiting.ready, false);
  assert.deepEqual(waiting.waiting, ['c']);
  const gone = [...fresh, device('d', [], NOW - 120 * DAY)];
  const stale = status(gone);
  assert.equal(stale.ready, true);
  assert.deepEqual(stale.stale, ['d']);
  const young = { ...stone, at: NOW - 3 * DAY };
  const early = retention.tombstoneStatus({
    entry: young,
    devices: fresh,
    now: NOW,
  });
  assert.equal(early.ready, false);
  assert.equal(early.isOld, false);
  const seen = status(fresh, { since: NOW - 2 * DAY });
  assert.equal(seen.ready, false);
  const lazy = [{ id: 'e', acked: (x) => x === id('m2'), lastSeen: NOW }];
  assert.equal(status(lazy).ready, true);
  assert.throws(
    () =>
      retention.tombstoneStatus({
        entry: entry('m1', FILE_A, 0, []),
        devices: [],
        now: NOW,
      }),
    { code: 'retention/not-tombstone' },
  );
});

test('an expired tombstone drops the file from every rule', async () => {
  const { retention } = await load();
  const file = entry('m1', FILE_A, 0, ['c0']);
  const stone = tomb('m2', FILE_A, 1, 'm1');
  const expired = new Set([stone.manifestId, file.manifestId]);
  const options = { entries: [file, stone], expired, now: NOW };
  assert.equal(retention.liveOf(options).size, 0);
  const stored = new Map([[id('m2'), { at: 0 }]]);
  assert.deepEqual(retention.planCollect({ ...options, stored }).remove, [
    id('m2'),
  ]);
});

test('completeness counts real chunks, not manifests', async () => {
  const { retention } = await load();
  const a = entry('m1', FILE_A, 0, ['c0', 'c1']);
  const b = entry('m2', FILE_B, 0, ['d0']);
  const stone = tomb('m3', 'C'.repeat(22), 1, 'm0');
  const have = new Set(['m1', 'm2', 'c0', 'd0'].map(id));
  const result = retention.completeness([a, b, stone], (x) => have.has(x));
  assert.deepEqual(result, {
    files: 2,
    complete: 1,
    chunks: 3,
    present: 2,
    incomplete: [FILE_A],
  });
});

test('descriptors come from opened manifests', async () => {
  const lib = await load();
  const user = 'cd'.repeat(32);
  const scope = lib.scopes.filesScope(user);
  const keyring = lib.keyring.createKeyring();
  const keyId = 'BAQEBAQEBAQEBAQEBAQEBA';
  const key = new Uint8Array(32).fill(5);
  await keyring.add({ scope, owner: user, epoch: 0, keyId, key });
  const file = { scope, key: { owner: user, epoch: 0, keyId } };
  Object.assign(file, { fileId: FILE_A, salt: 'A'.repeat(22) });
  const plaintext = new Uint8Array(2048).fill(3);
  const args = { keyring, file, index: 0, plaintext };
  const sealed = await lib.chunks.sealChunk(args);
  const manifest = await lib.manifests.createManifest({
    ...file,
    salt: new Uint8Array(16),
    length: 2048,
    chunkSize: 2048,
    media: { name: 'x', mime: 'a/b' },
    chunks: [{ id: sealed.id, plain: sealed.plain }],
    at: 5,
  });
  const mid = 'ab'.repeat(32);
  const described = lib.retention.describe(manifest, mid);
  assert.deepEqual(described, {
    manifestId: mid,
    fileId: FILE_A,
    rev: 0,
    state: 'final',
    parent: null,
    at: 5,
    chunks: [sealed.id],
  });
  const stone = await lib.manifests.createTombstone(manifest, { parent: mid });
  const entries = [described, lib.retention.describe(stone, id('m2'))];
  const plan = lib.retention.planDelete([described], FILE_A);
  assert.equal(plan.rev, stone.rev);
  assert.equal(lib.retention.activeOf(entries).get(FILE_A).state, 'deleted');
});
