'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { setImmediate: turn } = require('node:timers/promises');

const SCOPE = `personal:${'U'.repeat(21)}A`;
const KEY = `${'K'.repeat(42)}A`;

const load = async () => {
  const [shares, links, ids] = await Promise.all([
    import('../application/static/file-shares.js'),
    import('../application/static/file-links.js'),
    import('../application/static/ids.js'),
  ]);
  return { ...shares, ...links, ...ids };
};

const opId = () => randomBytes(16).toString('base64url').slice(0, 22);

const itemOf = (blob, name) => ({
  blob,
  key: KEY,
  details: '',
  name,
  mime: 'video/webm',
  size: 10,
});

const personalOf = () => {
  const records = new Map();
  const copies = new Map();
  const files = {
    copy: async (scope, file) => {
      const local = opId();
      const { from, ...item } = file;
      copies.set(local, { scope, from, item });
      return { local };
    },
  };
  const storedOf = (value) => {
    const file = value.file?.local ? copies.get(value.file.local).item : null;
    return file ? { ...value, file } : value;
  };
  const personal = {
    records,
    copies,
    set: (target, value) => {
      records.set(target, { value: storedOf(value), operation: opId() });
    },
    sourceOf: async (entity, target) => {
      const found = records.get(target);
      if (!found?.value.file) return null;
      const from = { chat: SCOPE, operation: found.operation };
      return { from, files: { file: found.value.file } };
    },
    mutate: async ({ target, fields, gone }) => {
      if (gone) records.delete(target);
      else personal.set(target, fields);
      return { id: target, state: 'committed' };
    },
    query: async ({ entity, target, limit, after = '' }) => {
      if (target) {
        const value = records.get(target)?.value ?? null;
        return { items: [{ id: target, value }], next: null };
      }
      const ids = [...records.keys()]
        .filter((id) => id.startsWith(`${entity}:`) && id > after)
        .sort();
      const shown = ids.slice(0, limit);
      const items = shown.map((id) => ({ id, value: records.get(id).value }));
      const next = ids.length > limit ? shown.at(-1) : null;
      return { items, next };
    },
  };
  return { personal, files };
};

const nodeOf = (personal, hashOf) => {
  const links = new Map();
  const holds = ({ digest, operation }) =>
    [...personal.records.values()].some(
      (one) => one.operation === operation && one.value.file?.blob === digest,
    );
  const node = {
    links,
    away: false,
    missing: false,
    refuse: new Map(),
    calls: [],
    link: async (args) => {
      node.calls.push(['link', args]);
      if (node.away) throw Object.assign(new Error('away'), { away: true });
      if (node.missing) {
        throw Object.assign(new Error('missing'), { code: 'files/missing' });
      }
      if (!holds(args)) {
        throw Object.assign(new Error('x'), { code: 'missing' });
      }
      links.set(args.hash, args);
      return { hash: args.hash, created: 1 };
    },
    unlink: async ({ hash }) => {
      node.calls.push(['unlink', hash]);
      await node.gate;
      if (node.away) throw Object.assign(new Error('away'), { away: true });
      const refused = node.refuse.get(hash);
      if (refused) throw Object.assign(new Error(refused), { code: refused });
      return links.delete(hash);
    },
    opens: async (token) => {
      const found = links.get(await hashOf(token));
      return Boolean(found) && holds(found);
    },
  };
  return node;
};

const pendingOf = () => {
  const set = new Set();
  return {
    set,
    add: async (hash) => set.add(hash),
    remove: async (hash) => set.delete(hash),
    list: async () => ({ hashes: [...set], next: '' }),
  };
};

const deviceOf = (lib, personal, files, node) =>
  lib.createShares({
    personal,
    files,
    node,
    pending: pendingOf(),
    scope: () => (personal.changed ? 'personal:other' : SCOPE),
  });

const setup = async () => {
  const lib = await load();
  const { personal, files } = personalOf();
  const node = nodeOf(personal, lib.tokenHashOf);
  const blob = 'ab'.repeat(32);
  personal.set('recordings:r1', { name: 'Talk', file: null });
  personal.records.get('recordings:r1').value.file = itemOf(blob, 'Talk');
  const device = deviceOf(lib, personal, files, node);
  return { lib, personal, files, node, blob, device };
};

test('a link hangs on its own record and outlives a rename', async () => {
  const { lib, personal, node, blob, device } = await setup();
  const recording = personal.records.get('recordings:r1');
  const made = await device.create('recordings', 'recordings:r1');
  assert.equal(made.linked, true);
  const { token, key } = lib.parseLink(made.url.split('#')[1]);
  assert.equal(key, KEY);
  const [copy] = personal.copies.values();
  assert.deepEqual(copy.from, { chat: SCOPE, operation: recording.operation });
  assert.equal(copy.item.blob, blob);
  const shared = personal.records.get(`shared:${made.hash}`);
  const { viewOf } = await import('../application/static/personal-merge.js');
  const item = { id: `shared:${made.hash}`, value: shared.value };
  const entries = viewOf('shared', { shared: [item] });
  assert.deepEqual(
    entries.map(({ key }) => key),
    [made.hash],
  );
  assert.equal(node.links.get(made.hash).operation, shared.operation);
  assert.notEqual(shared.operation, recording.operation);
  personal.set('recordings:r1', { name: 'Renamed', file: null });
  personal.records.get('recordings:r1').value.file = itemOf(blob, 'Renamed');
  assert.equal(await node.opens(token), true);
  assert.equal(await device.show(made.hash).then(({ url }) => url), made.url);
});

test('withdrawing offline repeats the unlink when back online', async () => {
  const { lib, personal, node, device } = await setup();
  const made = await device.create('recordings', 'recordings:r1');
  const { token } = lib.parseLink(made.url.split('#')[1]);
  node.away = true;
  assert.equal(await device.withdraw(made.hash), false);
  assert.equal(personal.records.has(`shared:${made.hash}`), false);
  assert.equal(node.links.has(made.hash), true);
  assert.equal(await device.show(made.hash), null);
  node.away = false;
  await device.flush();
  assert.equal(node.links.has(made.hash), false);
  assert.equal(await node.opens(token), false);
  const unlinks = node.calls.filter(([name]) => name === 'unlink');
  assert.equal(unlinks.length, 2);
});

test('a link made while the node is away is linked when shown', async () => {
  const { node, device } = await setup();
  node.away = true;
  const made = await device.create('recordings', 'recordings:r1');
  assert.equal(made.linked, false);
  assert.equal(node.links.size, 0);
  node.away = false;
  const shown = await device.show(made.hash);
  assert.equal(shown.linked, true);
  assert.equal(node.links.has(made.hash), true);
});

test('a second own device shows and withdraws the link', async () => {
  const { lib, personal, files, node, device } = await setup();
  const made = await device.create('recordings', 'recordings:r1');
  const other = deviceOf(lib, personal, files, node);
  const { links } = await other.list();
  assert.deepEqual(
    links.map(({ hash, url, name }) => ({ hash, url, name })),
    [{ hash: made.hash, url: made.url, name: 'Talk' }],
  );
  assert.equal(await other.withdraw(made.hash), true);
  assert.equal(node.links.size, 0);
  assert.deepEqual((await device.list()).links, []);
});

test('deleting a recording withdraws the links of its file', async () => {
  const { personal, node, blob, device } = await setup();
  const other = 'cd'.repeat(32);
  personal.set('recordings:r2', { name: 'Other', file: null });
  personal.records.get('recordings:r2').value.file = itemOf(other, 'Other');
  await device.create('recordings', 'recordings:r1');
  await device.create('recordings', 'recordings:r1');
  const kept = await device.create('recordings', 'recordings:r2');
  const found = await device.linksOf(blob);
  assert.deepEqual(
    found.map(({ name }) => name),
    ['Talk', 'Talk'],
  );
  assert.equal(await device.blobOf('recordings', 'recordings:r1'), blob);
  assert.equal(await device.blobOf('recordings', 'recordings:none'), '');
  assert.equal(await device.withdrawFile(blob), 2);
  assert.deepEqual([...node.links.keys()], [kept.hash]);
  await assert.rejects(device.create('recordings', 'recordings:none'), {
    code: 'files/missing',
  });
});

test('a refused unlink stays to be repeated and blocks no other', async () => {
  const { node, device } = await setup();
  const first = await device.create('recordings', 'recordings:r1');
  const second = await device.create('recordings', 'recordings:r1');
  node.refuse.set(first.hash, 'chats/rate');
  await device.withdraw(first.hash);
  await device.withdraw(second.hash);
  assert.deepEqual([...node.links.keys()], [first.hash]);
  node.refuse.clear();
  await device.flush();
  assert.equal(node.links.size, 0);
  const unlinks = node.calls.filter(([name]) => name === 'unlink');
  assert.equal(unlinks.length, 4);
  await device.flush();
  assert.equal(node.calls.filter(([name]) => name === 'unlink').length, 4);
});

test('an entry not stored yet is linked later, not failed', async () => {
  const { node, device } = await setup();
  node.missing = true;
  const made = await device.create('recordings', 'recordings:r1');
  assert.equal(made.linked, false);
  assert.equal((await device.show(made.hash)).linked, false);
  node.missing = false;
  assert.equal((await device.show(made.hash)).linked, true);
  assert.equal(node.links.has(made.hash), true);
});

test('a full account makes no copy and can still use a link', async () => {
  const { lib, personal, device, blob } = await setup();
  const made = await device.create('recordings', 'recordings:r1');
  for (let i = 1; i < 512; i++) {
    const token = lib.newToken();
    const hash = await lib.tokenHashOf(token);
    const file = itemOf(blob, 'Talk');
    personal.set(`shared:${hash}`, { token, file, on: true, at: i });
  }
  assert.equal((await device.linksOf(blob)).length, 512);
  await assert.rejects(device.create('recordings', 'recordings:r1'), {
    code: 'files/limit',
  });
  assert.equal(personal.copies.size, 1);
  assert.deepEqual(await device.show(made.hash), made);
  await device.withdraw(made.hash);
  const again = await device.create('recordings', 'recordings:r1');
  assert.notEqual(again.hash, made.hash);
});

test('a refused link leaves no broken entry', async () => {
  const { device, node } = await setup();
  node.link = async () => {
    throw Object.assign(new Error('Too many links'), {
      code: 'files/limit',
      away: true,
    });
  };
  await assert.rejects(device.create('recordings', 'recordings:r1'), {
    code: 'files/limit',
  });
  assert.deepEqual((await device.list()).links, []);
});

test('a bad hash never reaches the withdrawal queue', async () => {
  const { device, node } = await setup();
  for (const hash of ['', 'short', 'x'.repeat(44), null]) {
    await assert.rejects(device.withdraw(hash), { code: 'files/invalid' });
    await assert.rejects(device.show(hash), { code: 'files/invalid' });
  }
  assert.deepEqual(node.calls, []);
});

test('a denied request does not wait for a connection', async () => {
  const { node, device } = await setup();
  for (const code of ['admission/required', 'auth/required', 'files/invalid']) {
    node.link = async () => {
      throw Object.assign(new Error('Refused'), { code, away: true });
    };
    await assert.rejects(device.create('recordings', 'recordings:r1'), {
      code,
      message: code,
    });
    assert.deepEqual((await device.list()).links, []);
  }
});

test('a changed account cannot receive a copy or its token', async () => {
  const { device, personal, files } = await setup();
  const copy = files.copy;
  files.copy = async (...args) => {
    const result = await copy(...args);
    personal.changed = true;
    return result;
  };
  await assert.rejects(device.create('recordings', 'recordings:r1'), {
    code: 'personal/changed',
  });
  assert.deepEqual((await device.list()).links, []);
});

test('withdrawals that wait are kept in local storage', async () => {
  const { productStorage } = require('./fixtures/storage.js');
  const { createPending } = await load();
  const storage = await productStorage();
  const scope = async () => 'local:file-shares:test';
  const pending = createPending({ storage, scope });
  const first = 'a'.repeat(43);
  const second = 'b'.repeat(43);
  await pending.add(first);
  await pending.add(second);
  await pending.add(first);
  const { hashes, next } = await pending.list();
  assert.deepEqual(hashes.sort(), [first, second]);
  assert.equal(next, '');
  assert.equal(await pending.remove(first), true);
  assert.equal(await pending.remove(first), false);
  const again = createPending({ storage, scope });
  assert.deepEqual((await again.list()).hashes, [second]);
});

test('a withdrawal during a running pass is not left behind', async () => {
  const { node, device } = await setup();
  const first = await device.create('recordings', 'recordings:r1');
  const second = await device.create('recordings', 'recordings:r1');
  const gate = Promise.withResolvers();
  node.gate = gate.promise;
  const withdrawn = device.withdraw(first.hash);
  await turn();
  const later = device.withdraw(second.hash);
  gate.resolve();
  await Promise.all([withdrawn, later]);
  assert.equal(node.links.size, 0);
});

test('refused withdrawals do not hide later ones', async () => {
  const { productStorage } = require('./fixtures/storage.js');
  const lib = await load();
  const { personal, files } = personalOf();
  const node = nodeOf(personal, lib.tokenHashOf);
  const storage = await productStorage();
  const scope = async () => 'local:file-shares:test';
  const pending = lib.createPending({ storage, scope });
  const hashOf = (at) => String(at).padStart(43, 'h');
  const all = Array.from({ length: 150 }, (_, at) => hashOf(at));
  const good = new Set(all.filter((_, at) => at % 30 === 0));
  for (const hash of all) {
    if (!good.has(hash)) node.refuse.set(hash, 'chats/rate');
    await pending.add(hash);
  }
  const first = await pending.list();
  assert.equal(first.next !== '', true);
  assert.equal(
    [...good].every((hash) => first.hashes.includes(hash)),
    false,
  );
  const device = lib.createShares({
    personal,
    files,
    node,
    pending,
    scope: () => SCOPE,
  });
  await device.flush();
  const unlinked = node.calls.filter(([name]) => name === 'unlink');
  assert.equal(unlinked.length, all.length);
  const left = [];
  let cursor = '';
  do {
    const page = await pending.list(cursor);
    left.push(...page.hashes);
    cursor = page.next;
  } while (cursor);
  assert.equal(left.length, all.length - good.size);
  assert.equal(
    left.some((hash) => good.has(hash)),
    false,
  );
});
