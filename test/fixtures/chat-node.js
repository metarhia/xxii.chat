'use strict';

// A node in memory for tests of the worker's chat lists. It keeps entry
// lists with GlobalStorage, verifies entries against the account lists of
// `accounts` (account-build users) and checks `chat:` lists by their
// founding, `membersRule`, `prior`, the types they take, who may write
// and complete keys. It does not check who may change whose entry, so it
// serves forged changes as a dishonest node would. It keeps the newest
// `profile` of each author for `authors`.

const STATIC = '../../application/static/';
const PAGE = 50;
const LEADERS = ['owner', 'admin'];
const REMOVALS = ['delete', 'restore'];
const ROSTER_PAGE = 64;
const MEMBERS_PAGE = 256;
const KEYS_PAGE = 256;

const coded = (code) => Object.assign(new Error(code), { code });

const bySeq = (a, b) => a.seq - b.seq;

const createChatNode = async ({ accounts = null }) => {
  const { open } = require('globalstorage');
  const { productSchema } = await import(`${STATIC}storage-schema.js`);
  const lib = await import(`${STATIC}chat-entry.js`);
  const states = await import(`${STATIC}chat-states.js`);
  const listKeys = await import(`${STATIC}list-keys.js`);
  const storage = await open({ memory: true, schema: productSchema });
  const chats = new Map();
  const listeners = new Map();
  const node = { storage, chats, calls: [], gates: new Map(), lists: null };
  // Open chats an administrator shows in the catalogue
  node.listed = new Set();
  // Heads of comment lists that `read` gives beside a chat's page
  node.comments = new Map();

  const chatOf = (scope) => {
    let chat = chats.get(scope);
    if (chat !== undefined) return chat;
    chat = {
      scope,
      log: storage.entryLog('chat-entry', scope),
      members: new Map(),
      since: new Map(),
      at: new Map(),
      founding: null,
      roster: 0,
      owners: 0,
      shown: 0,
      about: null,
      profiles: new Map(),
      key: null,
      stale: false,
    };
    chats.set(scope, chat);
    return chat;
  };

  const accountOf = (userId) => accounts?.get(userId)?.state() ?? null;

  const parsedOf = (entry) => lib.readStored(entry).entry;

  const isKeyFresh = (chat) => {
    if (chat.key === null || chat.stale) return false;
    const isSame = (item) => accountOf(item[0])?.number === item[1];
    return chat.key.accounts.every(isSame);
  };

  const keysRule = (chat, parsed) => {
    const { header, body } = parsed;
    const members = [...chat.members.keys()];
    const numberOf = (id) => [id, accountOf(id)?.number ?? -1];
    const numbers = new Map(members.map(numberOf));
    try {
      listKeys.checkKeys(body, { members, numbers });
    } catch (error) {
      return error.code;
    }
    if (!isKeyFresh(chat)) return '';
    const isOther = chat.key.author !== header.userId;
    const isBreak = body.broken === chat.key.commit && isOther;
    return isBreak ? '' : 'keys/fresh';
  };

  const listRule = (chat, parsed) => {
    if (parsed.header.type === 'keys') return keysRule(chat, parsed);
    if (parsed.ct === null) return '';
    const isCurrent = isKeyFresh(chat) && parsed.header.key === chat.key.commit;
    return isCurrent ? '' : 'entry/key';
  };

  const typeRule = (chat, { header, body }) => {
    const founding = chat.founding ?? body?.founding;
    const writers = founding?.writers ?? 'all';
    const shown = lib.shownAs({ scope: chat.scope, writers });
    return lib.typesOf(shown).includes(header.type) ? '' : 'entry/type';
  };

  const membersRule = async (chat, { header, body }) => {
    try {
      await lib.checkFounding(chat.scope, header, body);
    } catch (error) {
      return error.code === 'entry/founding' ? 'entry/founding' : 'entry/body';
    }
    if (body.prior !== chat.roster) return 'entry/prior';
    const group = { roles: chat.members, owners: chat.owners };
    return states.membersRule(group, header.userId, body).code;
  };

  const writes = (chat, mode, role) => {
    if (chat.founding.writers === 'leaders') return LEADERS.includes(role);
    return mode === 'open' || (role !== undefined && role !== 'reader');
  };

  // Every `chat:` list has a roster: in open chats it names the leaders
  const ruleOf = async (chat, parsed) => {
    const { header } = parsed;
    const { kind, mode } = lib.chatOf(chat.scope);
    if (kind === 'direct') return '';
    const code = typeRule(chat, parsed);
    if (code !== '' || kind !== 'chat') return code;
    if (header.type === 'members') return membersRule(chat, parsed);
    if (chat.founding === null) return 'chats/unknown';
    const role = chat.members.get(header.userId);
    const isOther = mode !== 'open' && role === undefined;
    if (isOther) return 'chats/forbidden';
    if (header.type === 'about') {
      if (!LEADERS.includes(role)) return 'entry/denied';
      return header.target === (chat.about?.op ?? '') ? '' : 'entry/prior';
    }
    if (!writes(chat, mode, role)) return 'entry/denied';
    return mode === 'closed' ? listRule(chat, parsed) : '';
  };

  const applyMembers = (chat, parsed, seq) => {
    const { header, body } = parsed;
    const group = { roles: chat.members, owners: chat.owners };
    chat.owners = states.membersRule(group, header.userId, body).owners;
    if (body.founding !== undefined) chat.founding = body.founding;
    for (const { userId, role } of body.add) {
      if (!chat.members.has(userId)) chat.since.set(userId, seq);
      chat.members.set(userId, role);
      chat.at.set(userId, seq);
    }
    for (const userId of body.remove) {
      chat.members.delete(userId);
      chat.since.delete(userId);
      chat.at.delete(userId);
    }
    chat.roster = seq;
  };

  const applyListKeys = (chat, parsed, seq) => {
    const { header, body } = parsed;
    const accounts = body.envelopes.map((item) => [item[0], item[1]]);
    const { commit } = body;
    chat.key = { commit, seq, author: header.userId, accounts };
    chat.stale = false;
  };

  const newer = (chat, userId, opId, seq) => {
    const known = chat.profiles.get(userId);
    if (known === undefined || known.seq < seq) {
      chat.profiles.set(userId, { opId, seq });
    }
  };

  // A deleted picture goes, a restored one comes back unless replaced
  const applyRemoval = async (chat, { type, target }) => {
    const entry = await chat.log.find(target);
    if (entry === null) return;
    const { header } = parsedOf(entry);
    if (header.type !== 'profile') return;
    const { userId } = header;
    if (type === 'restore') {
      newer(chat, userId, target, entry.seq);
    } else if (chat.profiles.get(userId)?.opId === target) {
      chat.profiles.delete(userId);
    }
  };

  const applyStored = async (chat, parsed, seq) => {
    const { header } = parsed;
    const { type, userId, opId } = header;
    if (type === 'members') applyMembers(chat, parsed, seq);
    if (type === 'members') chat.stale = true;
    if (type === 'keys') applyListKeys(chat, parsed, seq);
    if (type === 'about') chat.about = { op: opId, seq };
    if (type === 'profile') newer(chat, userId, opId, seq);
    if (REMOVALS.includes(type)) await applyRemoval(chat, header);
  };

  const viewOf = (chat, head) => ({
    chat: chat.scope,
    seq: head.seq,
    hash: head.hash,
    period: head.period,
    shown: chat.shown,
  });

  const pathTo = async (chat, head, to, found) => {
    if (to < 1 || to >= head.seq) return;
    const path = await chat.log.verify({ from: head.seq, hash: head.hash, to });
    for (const entry of path.entries) {
      if (!found.has(entry.seq)) found.set(entry.seq, entry);
    }
  };

  // Sparse entries come with the skip paths from the head to each
  const withPaths = async (chat, entries) => {
    const { head } = await chat.log.read({ limit: 1 });
    const found = new Map(entries.map((entry) => [entry.seq, entry]));
    for (const entry of entries) await pathTo(chat, head, entry.seq, found);
    return { entries: [...found.values()].sort(bySeq), head };
  };

  const allEntries = async (chat) => {
    const all = [];
    let after = 0;
    for (;;) {
      const page = await chat.log.read({ after, limit: 128 });
      all.push(...page.entries);
      if (page.next === null) return all;
      after = page.next;
    }
  };

  // Appends a text as its author would, with the rules of the node
  const verified = async (text) => {
    try {
      const parsed = lib.readEntry(text);
      await lib.verifyListEntry(parsed, accountOf(parsed.header.userId));
      return { parsed, code: '' };
    } catch (error) {
      return { parsed: null, code: error.code ?? 'entry/parse' };
    }
  };

  const store = async (scope, text) => {
    const chat = chatOf(scope);
    const { parsed, code: invalid } = await verified(text);
    if (parsed === null) return { status: 'refused', seq: 0, code: invalid };
    const known = await chat.log.find(parsed.header.opId);
    if (known !== null) {
      const isSame = known.erased || known.content.op === text;
      if (isSame) return { status: 'duplicate', seq: known.seq, code: '' };
      return { status: 'refused', seq: 0, code: 'chats/conflict' };
    }
    const code = await ruleOf(chat, parsed);
    if (code !== '') return { status: 'refused', seq: 0, code };
    if (lib.isShown(parsed.header.type)) chat.shown++;
    const content = { op: text, shown: chat.shown };
    const item = { operation: parsed.header.opId, content };
    const result = await chat.log.append([item]);
    const { seq } = result.entries[0];
    await applyStored(chat, parsed, seq);
    return { status: 'stored', seq, code: '' };
  };

  const keyHint = (chat, args) => {
    const { after = '', limit = KEYS_PAGE } = args ?? {};
    const sorted = [...chat.members.keys()].sort();
    const rest = sorted.filter((id) => id > after);
    const ids = rest.slice(0, limit);
    const next = rest.length > limit ? ids.at(-1) : '';
    const memberOf = (id) => {
      const state = accountOf(id);
      return [id, state.number, state.public, state.head];
    };
    const { key } = chat;
    const stale = !isKeyFresh(chat);
    const hinted =
      key === null ? null : { commit: key.commit, seq: key.seq, stale };
    const named = hinted === null ? null : { ...hinted, author: key.author };
    return { key: named, members: ids.map(memberOf), next };
  };

  const headItem = (chat, head, userId) => ({
    chat: chat.scope,
    head: viewOf(chat, head),
    read: null,
    peer: null,
    role: chat.members.get(userId) ?? null,
    since: chat.since.get(userId) ?? 0,
    roster: chat.roster,
    about: chat.about,
  });

  const METHODS = {
    append: async (caller, { chat, ops }) => {
      const results = [];
      for (const text of ops) results.push(await store(chat, text));
      const { head } = await chatOf(chat).log.read({ limit: 1 });
      return { results, head: viewOf(chatOf(chat), head) };
    },

    read: async (caller, args) => {
      const chat = chatOf(args.chat);
      const { before, after, limit = PAGE, known = 0 } = args;
      const page = await chat.log.read({ before, after, limit });
      const { head } = page;
      const found = new Map(page.entries.map((entry) => [entry.seq, entry]));
      for (const to of [page.entries.at(-1)?.seq ?? 0, known]) {
        await pathTo(chat, head, to, found);
      }
      return {
        entries: [...found.values()].sort(bySeq),
        head: viewOf(chat, head),
        states: [],
        extra: [],
        comments: node.comments.get(chat.scope) ?? [],
      };
    },

    find: async (caller, args) => {
      const chat = chatOf(args.chat);
      const ops = new Set(args.ops ?? []);
      const commits = new Set(args.commits ?? []);
      const picked = [];
      for (const entry of await allEntries(chat)) {
        const parsed = parsedOf(entry);
        const isKeys = parsed.header.type === 'keys';
        const isNamed = isKeys && commits.has(parsed.body?.commit);
        if (ops.has(parsed.header.opId) || isNamed) picked.push(entry);
      }
      const { entries, head } = await withPaths(chat, picked);
      return { entries, head: viewOf(chat, head) };
    },

    keys: async (caller, args) => keyHint(chatOf(args.chat), args),

    roster: async (caller, args) => {
      const chat = chatOf(args.chat);
      const all = await allEntries(chat);
      const bySeqs = new Map(all.map((entry) => [entry.seq, entry]));
      const members = all.filter(
        (entry) =>
          entry.seq < (args.before ?? Infinity) &&
          parsedOf(entry).header.type === 'members',
      );
      const chain = [];
      const after = args.after ?? 0;
      let seq = members.at(-1)?.seq ?? 0;
      while (seq > after && chain.length < ROSTER_PAGE) {
        const entry = bySeqs.get(seq);
        chain.push(entry);
        seq = parsedOf(entry).body.prior;
      }
      const about = chat.about?.seq ?? 0;
      const isFirst = args.before === undefined && about > after;
      if (isFirst) chain.push(bySeqs.get(about));
      const { entries, head } = await withPaths(chat, chain);
      return {
        entries,
        head: viewOf(chat, head),
        states: [],
        extra: [],
        comments: [],
      };
    },

    members: async (caller, args) => {
      const chat = chatOf(args.chat);
      const after = args.after ?? '';
      const ids = [...chat.members.keys()].filter((id) => id > after).sort();
      const page = ids.slice(0, MEMBERS_PAGE);
      const items = page.map((userId) => ({
        userId,
        role: chat.members.get(userId),
        at: chat.at.get(userId),
        since: chat.since.get(userId),
      }));
      const next = ids.length > MEMBERS_PAGE ? page.at(-1) : null;
      const { head } = await chat.log.read({ limit: 1 });
      return { items, next, head: viewOf(chat, head) };
    },

    // Pins and unpins after `after` with their targets, all in one page
    pins: async (caller, args) => {
      const chat = chatOf(args.chat);
      const after = args.after ?? 0;
      const all = await allEntries(chat);
      const byOp = new Map(
        all.map((entry) => [parsedOf(entry).header.opId, entry]),
      );
      const picked = [];
      for (const entry of all) {
        const { type, target } = parsedOf(entry).header;
        const isPin = type === 'pin' || type === 'unpin';
        if (!isPin || entry.seq <= after) continue;
        picked.push(entry);
        if (byOp.has(target)) picked.push(byOp.get(target));
      }
      const { entries, head } = await withPaths(chat, picked);
      return { states: [], entries, next: 0, head: viewOf(chat, head) };
    },

    authors: async (caller, args) => {
      const chat = chatOf(args.chat);
      const profiles = [];
      const picked = [];
      for (const userId of new Set(args.users ?? [])) {
        const row = chat.profiles.get(userId);
        if (row === undefined) continue;
        profiles.push({ userId, seq: row.seq });
        const page = await chat.log.read({ after: row.seq - 1, limit: 1 });
        picked.push(page.entries[0]);
      }
      const { entries, head } = await withPaths(chat, picked);
      return { entries, profiles, left: [], head: viewOf(chat, head) };
    },

    heads: async (caller) => {
      const items = [];
      for (const chat of chats.values()) {
        if (!chat.members.has(caller.userId)) continue;
        const { head } = await chat.log.read({ limit: 1 });
        items.push(headItem(chat, head, caller.userId));
      }
      return { items, next: null };
    },

    subscribe: async () => true,

    catalogue: async (caller, args) => {
      const { after = '', limit = ROSTER_PAGE } = args ?? {};
      const listed = [...node.listed].filter((scope) => scope > after);
      const page = listed.sort().slice(0, limit);
      const cardOf = (scope) => {
        const chat = chatOf(scope);
        const { writers } = chat.founding;
        const shown = lib.shownAs({ scope, writers });
        return { chat: scope, shown, about: chat.about?.op ?? null };
      };
      const next = page.length === limit ? page.at(-1) : null;
      return { chats: page.map(cardOf), next };
    },

    list: async (caller, { chat, shown }) => {
      if (chatOf(chat).founding === null) throw coded('chats/unknown');
      if (shown) node.listed.add(chat);
      else node.listed.delete(chat);
      return true;
    },
  };

  const call = async (caller, method, args) => {
    node.calls.push({ caller, method, args });
    const gate = node.gates.get(method);
    if (gate !== undefined) await gate;
    const handler = METHODS[method];
    if (handler === undefined) throw coded('chats/invalid');
    return handler(caller, args);
  };

  // The `chats` unit of a device's connection
  node.apiFor = (user, label) => {
    const caller = {
      userId: user.userId,
      deviceId: user.devices[label].deviceId,
    };
    const api = { on: () => {}, off: () => {} };
    for (const method of Object.keys(METHODS)) {
      api[method] = (args) => call(caller, method, args);
    }
    api.on = (name, handler) =>
      listeners.set(`${caller.deviceId} ${name}`, handler);
    api.off = (name) => listeners.delete(`${caller.deviceId} ${name}`);
    return api;
  };

  // `chats/head` of a chat to a device, as after a change
  node.tellHead = async (scope, user, label) => {
    const chat = chatOf(scope);
    const { head } = await chat.log.read({ limit: 1 });
    const handler = listeners.get(`${user.devices[label].deviceId} head`);
    handler?.(viewOf(chat, head));
  };

  node.tellRemoved = (scope, user, label) => {
    const handler = listeners.get(`${user.devices[label].deviceId} removed`);
    handler?.({ chat: scope });
  };

  node.tellMark = (chat, user, label, userId, seq) => {
    const handler = listeners.get(`${user.devices[label].deviceId} mark`);
    handler?.({ chat, userId, seq });
  };

  node.store = store;
  node.entries = (scope) => allEntries(chatOf(scope));
  node.parsed = parsedOf;
  node.close = () => storage.close();
  return node;
};

module.exports = { createChatNode };
