'use strict';

// A node in memory for tests of the personal list. It keeps the entries
// of `personal:<userId>` with GlobalStorage, appends and reads the index
// one at a time in a list, checks PD1 and the place of a checkpoint,
// keeps the index of living names and answers the calls a device makes.
// Names in `hidden` are left out of the index and of reads, and with
// `loose` a checkpoint is stored at any place, as a dishonest or broken
// node would do. With `held`, the digests the node holds under an
// operation, an entry is stored only when its files are.

const STATIC = '../../application/static/';
const PAGE = 128;

const coded = (code) => Object.assign(new Error(code), { code });

const bySeq = (a, b) => a.seq - b.seq;

const byName = (a, b) => (a[0] < b[0] ? -1 : 1);

const createPersonalNode = async ({ accounts, held = null }) => {
  const { open } = require('globalstorage');
  const { productSchema } = await import(`${STATIC}storage-schema.js`);
  const lib = await import(`${STATIC}personal-list.js`);
  const storage = await open({ memory: true, schema: productSchema });
  const lists = new Map();
  const node = { storage, calls: [], refused: [], hidden: new Set() };
  node.loose = false;

  const listOf = (scope) => {
    let list = lists.get(scope);
    if (list !== undefined) return list;
    const log = storage.entryLog('chat-entry', scope);
    list = { scope, log, index: new Map(), checkpoint: 0, ops: new Map() };
    list.queue = Promise.resolve();
    lists.set(scope, list);
    return list;
  };

  const headOf = async (list) => {
    const { head } = await list.log.read({ limit: 1 });
    const { seq, hash, period } = head;
    return { chat: list.scope, seq, hash, period, shown: 0 };
  };

  const pathTo = async (list, head, to, found) => {
    if (to < 1 || to >= head.seq) return;
    const { hash } = head;
    const path = await list.log.verify({ from: head.seq, hash, to });
    for (const entry of path.entries) {
      if (!found.has(entry.seq)) found.set(entry.seq, entry);
    }
  };

  // Entries with the skip paths from the head to each seq of `targets`
  const withPaths = async (list, entries, targets) => {
    const head = await headOf(list);
    const found = new Map(entries.map((entry) => [entry.seq, entry]));
    for (const to of targets) await pathTo(list, head, to, found);
    return { entries: [...found.values()].sort(bySeq), head };
  };

  const entryAt = async (list, seq) => {
    const page = await list.log.read({ after: seq - 1, limit: 1 });
    return page.entries[0];
  };

  // Each digest the entry names, and only these, are under its operation
  const isStaged = (list, header) => {
    if (held === null) return true;
    const ids = held(list.scope, header.opId);
    const isNamed = header.blobs.every((id) => ids.includes(id));
    return isNamed && ids.length === header.parts;
  };

  const refused = (code) => {
    node.refused.push(code);
    return { status: 'refused', seq: 0, code };
  };

  const verified = async (text) => {
    try {
      const parsed = lib.readPersonalEntry(text);
      const account = accounts(parsed.header.userId);
      await lib.verifyPersonalEntry(parsed, account, Date.now());
      return { parsed, account, code: '' };
    } catch (error) {
      return { parsed: null, account: null, code: error.code ?? 'entry/parse' };
    }
  };

  // PD1, and a checkpoint only at the head its `live` was taken at
  const store = async (list, caller, text) => {
    const { parsed, account, code } = await verified(text);
    if (parsed === null) return refused(code);
    const { header } = parsed;
    const isOwn = header.scope === list.scope && header.userId === caller;
    if (!isOwn) return refused('entry/scope');
    if (header.number !== account.number) return refused('entry/key');
    if (!isStaged(list, header)) return refused('entry/blobs');
    const known = list.ops.get(header.opId);
    if (known !== undefined) {
      if (known.text !== text) return refused('chats/conflict');
      return { status: 'duplicate', seq: known.seq, code: '' };
    }
    const head = await headOf(list);
    const isPoint = header.type === 'checkpoint';
    const living = list.index.get(header.name) ?? 0;
    const expected = isPoint ? head.seq : living;
    const isLoose = isPoint && node.loose;
    if (header.prev !== expected && !isLoose) return refused('entry/prior');
    const item = { operation: header.opId, content: { op: text } };
    const result = await list.log.append([item]);
    const { seq } = result.entries[0];
    list.ops.set(header.opId, { seq, text });
    if (isPoint) list.checkpoint = seq;
    else if (header.type === 'set') list.index.set(header.name, seq);
    else list.index.delete(header.name);
    return { status: 'stored', seq, code: '' };
  };

  // One append at a time in a list, as in the node's queue of the scope
  const serial = (list, task) => {
    const run = list.queue.then(task);
    list.queue = run.catch(() => {});
    return run;
  };

  const shownIndex = (list) =>
    [...list.index].filter((item) => !node.hidden.has(item[0])).sort(byName);

  const METHODS = {
    'chats/append': async (caller, { chat, ops }) => {
      const list = listOf(chat);
      const results = [];
      const append = async () => {
        for (const text of ops) results.push(await store(list, caller, text));
      };
      await serial(list, append);
      return { results, head: await headOf(list) };
    },

    // The index with the head it was taken at, in the list's queue
    'personal/index': async (caller, { after = '', limit = 256 }) => {
      const list = listOf(`personal:${caller}`);
      const page = async () => {
        const all = shownIndex(list).filter((item) => item[0] > after);
        const names = all.slice(0, limit);
        const isMore = all.length > names.length;
        const next = isMore ? names.at(-1)[0] : null;
        const head = await headOf(list);
        return { names, checkpoint: list.checkpoint, head, next };
      };
      return serial(list, page);
    },

    'personal/read': async (caller, { names }) => {
      const list = listOf(`personal:${caller}`);
      const entries = [];
      for (const name of names) {
        const seq = list.index.get(name);
        const isShown = seq !== undefined && !node.hidden.has(name);
        if (isShown) entries.push(await entryAt(list, seq));
      }
      const seqs = entries.map((entry) => entry.seq);
      return withPaths(list, entries, seqs);
    },

    'chats/read': async (caller, args) => {
      const list = listOf(args.chat);
      const { after, limit = PAGE, known = 0 } = args;
      const page = await list.log.read({ after, limit });
      const last = page.entries.at(-1)?.seq ?? 0;
      return withPaths(list, page.entries, [last, known]);
    },
  };

  // A device's connection: `online` false makes each call fail as offline
  node.clientOf = (userId) => {
    const client = { online: true };
    client.call = async (method, args) => {
      if (!client.online) throw coded('sync/offline');
      node.calls.push({ userId, method, args });
      return METHODS[method](userId, args);
    };
    client.api = { online: () => client.online, call: client.call };
    return client;
  };

  node.listOf = (userId) => listOf(`personal:${userId}`);
  node.close = () => storage.close();
  return node;
};

module.exports = { createPersonalNode };
