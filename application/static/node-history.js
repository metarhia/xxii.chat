import { coded, hex, isCount, isPlainObject, utf8 } from './canonical.js';
import { isChat, readEntry } from './chat-entry.js';
import { createRelayUnit } from './relay-unit.js';
import { storageProducts } from './storage-products.js';
import { productId } from './storage-schema.js';

const UNIT = 'periods';
const NODE = 'period-node';
const FINDING = 'period-finding';
const SCOPE = 'local:periods';
const LOG = 'chat-entry';
const DAY_MS = 86400000;
const RETRY_MS = 300000;
const RETRIES = 3;
const MAX_OPENED = 256;
const MAX_FINDINGS = 64;
const MAX_CHECKS = 4;
const MAX_REASON = 1024;
const SCAN_LIMIT = 32;
const SCAN_PAGES = 2;
const KEY_ID = 32;
const UNKNOWN_KEY = 'Unknown key version';
const BAD_KEY = 'Invalid key history';
const OTHER_LIST = 'Proof of another list';
const NOT_PROVEN = 'The proof does not cover the message';
const NOT_KEPT = 'The proof names another record under a kept seq';
const NO_RECORDS = 'No records';
const OTHER_NODE = 'Record of another node';
const NEW_STORAGE = 'The node runs a new storage';
const UNVERIFIABLE = 'unverifiable';
const KEY_PROBLEMS = [
  'The trusted version is missing',
  'Another key under the trusted version',
];
const KINDS = new Map([
  ['conflict', 'conflict'],
  ['rollback', 'rollback'],
  ['key', 'key'],
  ['Bad signature', 'signature'],
  [OTHER_NODE, 'node'],
  ['Not linked to the record', 'previous'],
  ['Wrong skip link', 'previous'],
  ['Key version does not sign this record', 'replaced'],
]);
const ACCEPTED = ['same', 'extends'];
// The node hears of a kept record it no longer gives and stops closing
// periods until an administrator restarts it
const NOTICED = ['conflict', 'rollback'];
const LIBRARY = [
  'comparePeriodRecords',
  'compareRecordReference',
  'verifyEntryProof',
  'verifyNodeKeys',
  'periodHash',
];
// Signed on an administrator's device
const ADMIN_LIBRARY = ['endorseNodeKey', 'signRestart', 'periodHash'];
const TIMERS = {
  set: (task, delay) => setTimeout(task, delay),
  clear: (id) => clearTimeout(id),
};

const codeOf = (error) => (typeof error?.code === 'string' ? error.code : '');

const isSeq = (value) => isCount(value) && value > 0;

const keyOf = async (text) => {
  const digest = await crypto.subtle.digest('SHA-256', utf8(text));
  return hex(new Uint8Array(digest)).slice(0, KEY_ID);
};

const isRecord = (record) =>
  isPlainObject(record) && isSeq(record.seq) && isCount(record.start);

const sameRecord = (left, right) =>
  isRecord(left) &&
  isRecord(right) &&
  left.seq === right.seq &&
  left.signature === right.signature;

// `name` is the storage of the node from the description it signed;
// `record` the newest record this device checked of it
const blankNode = (address) => ({
  address,
  name: '',
  chain: 0,
  trusted: null,
  seen: 0,
  trustedAt: 0,
  record: null,
  checked: 0,
  used: 0,
  opened: {},
});

const trustedOf = (history) => {
  const newest = history?.versions?.at?.(-1);
  if (!isPlainObject(newest) || !isCount(newest.version)) return null;
  if (typeof newest.publicKey !== 'string') return null;
  return { version: newest.version, publicKey: newest.publicKey };
};

const newestEndorsed = (key) => {
  let newest = key.trusted;
  for (const item of key.check?.versions ?? []) {
    if (!item.endorsed || item.version <= newest.version) continue;
    newest = { version: item.version, publicKey: item.publicKey };
  }
  return newest;
};

const keyStatus = (check) => {
  if (check.valid) return '';
  const isBroken = check.versions.some((item) => !item.endorsed);
  const isForged = KEY_PROBLEMS.includes(check.reason);
  const isFound = isForged || (isBroken && check.reason !== BAD_KEY);
  return isFound ? 'key' : UNVERIFIABLE;
};

const kindOf = ({ status, reason }) =>
  KINDS.get(status) ?? KINDS.get(reason) ?? '';

const isListOf = (proof, chat) =>
  proof?.entity === LOG && proof?.scope === chat;

const referenceOf = (entry, chat, localAuthor) => {
  try {
    const { record, userId } = readEntry(entry.content.op).header;
    return localAuthor(chat, userId) ? record : null;
  } catch {
    return null;
  }
};

const findingView = (data) => ({
  id: data.id,
  node: data.node,
  kind: data.kind,
  reason: data.reason,
  record: data.record,
  start: data.start,
  chat: data.chat,
  seq: data.seq,
  at: data.at,
  noticed: data.noticed,
  settled: data.settled ?? 0,
});

const newestFirst = (a, b) => b.at - a.at;

const serial = () => {
  let tail = Promise.resolve();
  return (task) => {
    const result = tail.then(task);
    tail = result.catch(() => {});
    return result;
  };
};

const createRunner = (report) => {
  const runner = {
    task: async () => {},
    running: null,
    again: false,
    closed: false,
    run: null,
    soon: null,
  };
  const loop = async () => {
    do {
      runner.again = false;
      await runner.task().catch((error) => {
        if (codeOf(error) === '') report(error);
      });
    } while (runner.again && !runner.closed);
  };
  runner.run = () => {
    if (runner.running === null) {
      runner.running = loop().finally(() => {
        runner.running = null;
      });
    } else {
      runner.again = true;
    }
    return runner.running;
  };
  runner.soon = () => {
    if (!runner.closed) runner.run().catch(report);
  };
  return runner;
};

const createNodeHistory = (options) => {
  const { storage, connection, library, broadcast, recover } = options;
  const { localAuthor = () => true } = options;
  const { report = () => {}, now = Date.now, timers = TIMERS } = options;
  const { finding = () => {}, signKey = async () => null } = options;
  const products = storageProducts(storage);
  const lock = serial();
  const configured = new WeakSet();
  const failures = new Map();
  const checking = new Set();
  const recent = new Map();
  const told = new Set();
  const runner = createRunner(report);
  let retry = null;
  let isClosed = false;

  const isReady = () =>
    !isClosed && LIBRARY.every((name) => typeof library?.[name] === 'function');

  const linkOf = () => {
    const found = connection();
    if (!found?.client?.active || typeof found.address !== 'string') {
      return null;
    }
    return { ...found, name: found.name ?? '' };
  };

  const configure = (api) => {
    if (!configured.has(api)) {
      configured.add(api);
      api.on('closed', runner.soon);
      api.on('clock', (clock) => broadcast('nodehistory/clock', clock));
    }
    return api;
  };

  const unit = createRelayUnit(UNIT, 'sync/offline', configure);

  const apiOf = async (link) => {
    const api = await unit(link.client);
    if (isClosed) throw coded('periods/closed');
    return api;
  };

  const nodeOf = async (address) => {
    const key = await keyOf(address);
    const found = await products.read(key, { entity: NODE, scope: SCOPE });
    return { key, node: { ...blankNode(address), ...found?.data } };
  };

  const saveNode = (key, node) => {
    if (isClosed) throw coded('periods/closed');
    return products.set(NODE, SCOPE, key, { ...node, used: now() });
  };

  const changeNode = (address, change) =>
    lock(async () => {
      const { key, node } = await nodeOf(address);
      const next = change(node);
      await saveNode(key, next);
      return next;
    });

  const findingsOf = async () => {
    const found = [];
    for await (const item of products.scan(FINDING, SCOPE)) {
      if (item !== null) found.push(item.data);
    }
    return found.sort(newestFirst);
  };

  const prune = async (address) => {
    const own = (await findingsOf()).filter((item) => item.node === address);
    for (const item of own.slice(MAX_FINDINGS)) {
      const id = productId(FINDING, SCOPE, item.id);
      await storage.delete(id, { entity: FINDING, scope: SCOPE });
    }
  };

  const found = (address, kind, details) =>
    lock(async () => {
      const { chain, reason, record = 0, start = -1 } = details;
      const { chat = '', seq = 0 } = details;
      const { node } = await nodeOf(address);
      if (node.chain !== chain) return null;
      const named = [address, chain, kind, reason, record, start, chat, seq];
      const id = await keyOf(JSON.stringify(named));
      const options = { entity: FINDING, scope: SCOPE };
      const known = await products.read(id, options);
      if (known !== null) return findingView(known.data);
      if (isClosed) throw coded('periods/closed');
      const at = now();
      const data = { id, node: address, kind, reason, record, start };
      const made = { ...data, chat, seq, at, noticed: false, settled: 0 };
      await products.set(FINDING, SCOPE, id, made);
      await prune(address);
      const view = findingView(made);
      broadcast('nodehistory/finding', view);
      finding(view);
      return view;
    });

  const recordsOf = async (api, args) => {
    const { records } = await api.path(args);
    if (!Array.isArray(records)) throw coded('periods/shape');
    return records;
  };

  const keyCheck = async (api, pass) => {
    const { trusted, name, address, chain } = pass;
    const history = await api.key();
    if (name !== '' && history?.node !== name) {
      const status = 'node';
      return { trusted, check: null, status, reason: OTHER_NODE };
    }
    const kept = trusted ?? trustedOf(history);
    if (kept === null) {
      const status = UNVERIFIABLE;
      return { trusted: kept, check: null, status, reason: BAD_KEY };
    }
    const seen = Math.max(pass.seen ?? 0, trusted?.version ?? 0);
    const options = { trusted: kept, seen };
    const check = await library.verifyNodeKeys(history, options);
    const status = keyStatus(check);
    const version = check.versions.at(-1)?.version;
    if (check.valid && address && version > seen) {
      await changeNode(address, (node) => {
        if (node.chain !== chain) throw coded('periods/changed');
        return { ...node, seen: Math.max(node.seen, version) };
      });
    }
    return { trusted: kept, check, status, reason: check.reason };
  };

  const pathOf = async (api, from, to, options) => {
    let path = await recordsOf(api, { from, to });
    const head = path[0];
    let anchor = options;
    while (path.length > 1 && path.at(-1)?.seq > from) {
      const last = path.at(-1);
      if (!isRecord(last) || last.seq >= path[0]?.seq) break;
      const result = await library.comparePeriodRecords(last, path, anchor);
      if (!ACCEPTED.includes(result.status)) return { result };
      anchor = { trusted: last };
      path = await recordsOf(api, { from, to: last.seq });
    }
    return { head, path, anchor };
  };

  const compareWith = async (api, pass) => {
    const { kept, path } = pass;
    const key = await keyCheck(api, pass);
    if (key.status !== '') return { key, result: key };
    if (kept !== null && path.length === 0) {
      const result = { status: 'rollback', record: null, reason: NO_RECORDS };
      return { key, result };
    }
    const options = { publicKey: key.check.publicKey };
    const top = path[0];
    const newer = kept && top.seq > kept.seq;
    const page = newer
      ? await pathOf(api, kept.seq, top.seq, options)
      : { head: top, path, anchor: options };
    if (page.result) return { key, result: page.result };
    const { head, anchor } = page;
    if (pass.name && head && head.node !== pass.name) {
      const result = { status: 'node', record: head, reason: OTHER_NODE };
      return { key, result };
    }
    const result = await library.comparePeriodRecords(kept, page.path, anchor);
    if (!ACCEPTED.includes(result.status)) return { key, result };
    if (newer && !sameRecord(top, head)) {
      const reason = 'The path misses the newest record';
      return { key, result: { status: UNVERIFIABLE, record: top, reason } };
    }
    return { key, result: { ...result, record: head } };
  };

  const compare = async (api, pass) => {
    const first = await compareWith(api, pass);
    if (first.result.reason !== UNKNOWN_KEY) return first;
    const seen = newestEndorsed(first.key).version;
    return compareWith(api, { ...pass, seen });
  };

  const accept = (pass, trusted, record) =>
    lock(async () => {
      const { address, chain } = pass;
      const { key, node } = await nodeOf(address);
      if (node.chain !== chain || trusted.version < node.seen) return;
      failures.delete(address);
      await saveNode(key, { ...node, trusted, record, checked: now() });
      broadcast('nodehistory/changed', { node: address });
    });

  const later = () => {
    if (retry !== null || isClosed) return;
    retry = timers.set(() => {
      retry = null;
      runner.soon();
    }, RETRY_MS);
  };

  const recordDetails = (record) => ({
    record: record?.seq ?? 0,
    start: record?.start ?? -1,
  });

  const postpone = async (pass, reason, record) => {
    const { address, chain } = pass;
    const known = failures.get(address);
    const count = known?.reason === reason ? known.count + 1 : 1;
    failures.set(address, { reason, count });
    if (count >= RETRIES) {
      failures.delete(address);
      const details = { chain, reason, ...recordDetails(record) };
      await found(address, UNVERIFIABLE, details);
      return;
    }
    later();
  };

  // Once for each kept record; the node may not hear it, a finding stays
  const notice = async (api, kept) => {
    const name = `${kept.node} ${kept.seq} ${kept.signature}`;
    if (told.has(name)) return;
    told.add(name);
    await api.notice({ record: kept }).catch(() => false);
  };

  const judge = async (pass, compared) => {
    const { address, chain, api, kept } = pass;
    const { status, record, reason } = compared.result;
    if (ACCEPTED.includes(status)) {
      await accept(pass, newestEndorsed(compared.key), record);
      return;
    }
    const kind = kindOf(compared.result);
    if (kind === '') {
      await postpone(pass, reason, record);
      return;
    }
    const details = { chain, reason, ...recordDetails(record) };
    await found(address, kind, details);
    if (NOTICED.includes(kind) && kept !== null) await notice(api, kept);
  };

  const settle = async (address, at) => {
    for (const item of await findingsOf()) {
      const isOpen = item.node === address && !(item.settled > 0);
      if (!isOpen || item.at > at) continue;
      await products.set(FINDING, SCOPE, item.id, { ...item, settled: at });
    }
  };

  // A new chain: the device checks from what the node gives now; only the
  // person's trust settles the findings before it
  const restart = (address, name, kept, settles) =>
    lock(async () => {
      const { trusted = null, record = null, recovery = null } = kept;
      const { key, node } = await nodeOf(address);
      const at = now();
      await saveNode(key, {
        ...node,
        name,
        chain: node.chain + 1,
        recovery,
        trusted,
        seen: trusted?.version ?? 0,
        trustedAt: at,
        record,
        checked: at,
        opened: {},
      });
      if (settles) await settle(address, at);
      failures.delete(address);
      recent.clear();
      broadcast('nodehistory/changed', { node: address });
      return at;
    });

  // Another storage under the same identity: a node without a signed
  // history goes on with it, one with a history waits for the person
  const renamed = async (link, node) => {
    const { address, name } = link;
    if (node.record === null && !node.seen) {
      await restart(address, name, {}, false);
      return (await nodeOf(address)).node;
    }
    const reason = NEW_STORAGE;
    await found(address, 'storage', { chain: node.chain, reason });
    return null;
  };

  const checkLink = (link) => {
    const live = linkOf();
    const same = live?.client === link.client && live.name === link.name;
    if (!same || live.device !== link.device || live.address !== link.address) {
      throw coded('sync/offline');
    }
  };

  const resume = async (link, node) => {
    if (!node.recovery || !recover) return;
    const { device, progress } = node.recovery;
    if (device !== (link.device ?? '')) return;
    const save = (next) =>
      changeNode(link.address, (known) => {
        checkLink(link);
        if (known.chain !== node.chain) throw coded('periods/changed');
        const recovery = next === null ? null : { device, progress: next };
        return { ...known, recovery };
      });
    checkLink(link);
    await recover(link.name, progress, save);
    await save(null);
  };

  const refreshOnce = async () => {
    const link = linkOf();
    if (link === null || !isReady()) return;
    const api = await apiOf(link);
    const { address, name } = link;
    let { node } = await nodeOf(address);
    if (node.name === '' && name !== '') {
      node = await changeNode(address, (known) => ({ ...known, name }));
    } else if (name !== '' && node.name !== name) {
      node = await renamed(link, node);
      if (node === null) return;
    }
    const { chain, trusted, seen, record: kept } = node;
    const path = await recordsOf(api, {});
    if (kept === null && path.length === 0) {
      await changeNode(address, (known) => ({ ...known, checked: now() }));
    } else {
      const pass = { address, chain, trusted, seen, kept, name, path, api };
      const compared = await compare(api, pass);
      await judge(pass, compared);
      if (!ACCEPTED.includes(compared.result.status)) return;
    }
    await resume(link, node);
  };

  runner.task = () =>
    refreshOnce().catch((error) => {
      later();
      throw error;
    });

  const connected = async () => {
    const link = linkOf();
    if (link === null || !isReady()) return;
    const api = await apiOf(link);
    await api.subscribe();
    await runner.run();
  };

  const trust = async (args) => {
    const address = args?.node;
    if (typeof address !== 'string') throw coded('periods/invalid');
    if (!isReady()) throw coded('periods/disabled');
    const link = linkOf();
    if (link === null) throw coded('sync/offline');
    if (link.address !== address) throw coded('periods/invalid');
    const api = await apiOf(link);
    const path = await recordsOf(api, {});
    const { name } = link;
    const pass = { trusted: null, kept: null, name, path };
    const { key, result } =
      path.length === 0
        ? { key: null, result: { status: 'same', record: null } }
        : await compare(api, pass);
    if (!ACCEPTED.includes(result.status)) {
      throw coded('periods/unverifiable');
    }
    const trusted = key === null ? null : newestEndorsed(key);
    checkLink(link);
    const recovery = recover
      ? { device: link.device ?? '', progress: {} }
      : null;
    const kept = { trusted, record: result.record, recovery };
    const at = await restart(address, name, kept, true);
    if (recovery) await runner.run();
    return { node: address, trustedAt: at, record: result.record?.seq ?? 0 };
  };

  const nameOf = async (address) => {
    const link = linkOf();
    if (link?.address === address && link.name !== '') return link.name;
    return (await nodeOf(address)).node.name;
  };

  const copyOf = async (address, chat) =>
    storage.entryCopy(LOG, chat, await nameOf(address));

  const entryAt = async (address, chat, seq) => {
    const copy = await copyOf(address, chat);
    const page = await copy.read({ after: seq - 1, limit: 1 });
    const entry = page.entries[0];
    return entry?.seq === seq ? entry : null;
  };

  // An entry of a period the kept record closed
  const coveredEntry = async (address, chat, record) => {
    if (record === null) return null;
    const copy = await copyOf(address, chat);
    let before;
    for (let page = 0; page < SCAN_PAGES; page++) {
      const { entries } = await copy.scan({ before, limit: SCAN_LIMIT });
      const covered = entries.find((entry) => entry.period <= record.start);
      if (covered !== undefined) return covered;
      if (entries.length < SCAN_LIMIT) return null;
      before = entries.at(-1).seq;
    }
    return null;
  };

  const askProof = async (api, chat, seq) => {
    try {
      const { proof } = await api.prove({ chat, seq });
      return proof;
    } catch (error) {
      if (codeOf(error) === 'periods/open') return null;
      throw error;
    }
  };

  const refreshed = async (address) => {
    const asked = now();
    await runner.run();
    const { node } = await nodeOf(address);
    return node.checked >= asked;
  };

  const keptFor = async (address, proof) => {
    const { node } = await nodeOf(address);
    if (sameRecord(proof?.record, node.record)) return node;
    const isCurrent = await refreshed(address);
    return isCurrent ? (await nodeOf(address)).node : null;
  };

  const invalid = async (address, node, details) => {
    const { chain, record } = node;
    const full = { chain, ...recordDetails(record), ...details };
    await found(address, 'proof', full);
    return { result: 'invalid', reason: details.reason };
  };

  const proveEntry = async (link, chat, entry) => {
    const { address } = link;
    const api = await apiOf(link);
    const proof = await askProof(api, chat, entry.seq);
    if (proof === null) return { result: 'open' };
    const node = await keptFor(address, proof);
    if (node === null || node.record === null) return { result: 'unknown' };
    const { record } = node;
    const place = { chat, seq: entry.seq };
    if (!isListOf(proof, chat)) {
      return invalid(address, node, { ...place, reason: OTHER_LIST });
    }
    if (proof.record?.seq > record.seq) return { result: 'unknown' };
    const older = isRecord(proof.record) && proof.record.seq < record.seq;
    if (!older && !sameRecord(proof.record, record)) {
      return invalid(address, node, { ...place, reason: NOT_KEPT });
    }
    const page = older
      ? await pathOf(api, proof.record.seq, record.seq, { trusted: record })
      : { anchor: { trusted: record }, path: [record] };
    if (page.result) {
      return invalid(address, node, { ...place, reason: page.result.reason });
    }
    const checked = await library.verifyEntryProof(proof, {
      entry,
      kept: page.anchor.trusted,
      path: page.path,
    });
    const proven = entry.erased ? 'link' : 'entry';
    if (!checked.valid || checked.proven !== proven) {
      const reason = checked.valid ? NOT_PROVEN : checked.reason;
      return invalid(address, node, { ...place, reason });
    }
    const { start, end } = proof.record;
    return { result: 'valid', proven, start, end };
  };

  // The record an entry names, checked by its author's device, against
  // the one this device kept: another one under a seq shows two histories
  const checkReference = async (link, chat, entry) => {
    const reference = referenceOf(entry, chat, localAuthor);
    if (reference === null || !isSeq(reference.seq)) return;
    const { address } = link;
    const { node } = await nodeOf(address);
    let kept = node.record;
    if (kept === null) return;
    const api = await apiOf(link);
    const key = await keyCheck(api, node);
    if (key.status !== '') {
      await judge({ ...node, api, kept }, { key, result: key });
      return;
    }
    const { publicKey } = key.check;
    const signer = await publicKey(kept, true);
    if (reference.seq > kept.seq || signer === false) {
      await runner.run();
      const current = (await nodeOf(address)).node;
      if (current.chain !== node.chain) return;
      if (current.record.seq <= kept.seq) return;
      kept = current.record;
      if (reference.seq > kept.seq) return;
    }
    const page = await pathOf(api, reference.seq, kept.seq, { trusted: kept });
    if (page.result) return;
    const result = await library.compareRecordReference(
      page.anchor.trusted,
      reference,
      page.path,
      { publicKey },
    );
    if (result.status !== 'conflict') return;
    const { chain } = node;
    const details = { chain, reason: result.reason, record: reference.seq };
    await found(address, 'reference', { ...details, chat, seq: entry.seq });
  };

  const markOpened = (address, chat) =>
    changeNode(address, (node) => {
      const opened = { ...node.opened, [chat]: now() };
      const names = Object.keys(opened);
      if (names.length > MAX_OPENED) {
        const oldest = names.sort((a, b) => opened[a] - opened[b])[0];
        delete opened[oldest];
      }
      return { ...node, opened };
    });

  const skip = (name, until) => {
    recent.delete(name);
    recent.set(name, until);
    if (recent.size > MAX_OPENED) recent.delete(recent.keys().next().value);
  };

  const checkOpened = async (link, chat, name) => {
    const { address } = link;
    const { node } = await nodeOf(address);
    const last = node.opened[chat] ?? 0;
    if (now() - last < DAY_MS) {
      skip(name, last + DAY_MS);
      return;
    }
    skip(name, now() + RETRY_MS);
    const entry = await coveredEntry(address, chat, node.record);
    if (entry === null) return;
    const { result } = await proveEntry(link, chat, entry);
    if (result === 'open' || result === 'unknown') return;
    if (result === 'valid') await checkReference(link, chat, entry);
    await markOpened(address, chat);
    skip(name, now() + DAY_MS);
  };

  const opened = (chat) => {
    const link = linkOf();
    if (link === null || !isChat(chat) || !isReady()) return null;
    const name = `${link.address} ${chat}`;
    const isBusy = checking.has(name) || checking.size >= MAX_CHECKS;
    if (isBusy || now() < (recent.get(name) ?? 0)) return null;
    checking.add(name);
    return checkOpened(link, chat, name)
      .catch((error) => {
        if (codeOf(error) === '') report(error);
      })
      .finally(() => checking.delete(name));
  };

  const lastNode = async () => {
    let newest = null;
    for await (const item of products.scan(NODE, SCOPE)) {
      const node = item?.data;
      if (node && (newest === null || node.used > newest.used)) newest = node;
    }
    return newest && { ...blankNode(newest.address), ...newest };
  };

  const currentNode = async () => {
    const link = linkOf();
    return link ? (await nodeOf(link.address)).node : lastNode();
  };

  const check = async (args) => {
    const { chat, seq } = args ?? {};
    if (!isChat(chat) || !isSeq(seq)) throw coded('periods/invalid');
    if (!isReady()) throw coded('periods/disabled');
    const node = await currentNode();
    if (node === null) return { result: 'missing', period: 0 };
    const entry = await entryAt(node.address, chat, seq);
    if (entry === null) return { result: 'missing', period: 0 };
    const link = linkOf();
    if (link === null) return { result: 'offline', period: entry.period };
    const proved = await proveEntry(link, chat, entry);
    return { start: -1, end: 0, ...proved, period: entry.period };
  };

  // The record an entry this device signs names: the newest it checked of
  // the storage the node runs now
  const newest = async () => {
    if (isClosed || !isReady()) return null;
    const node = await currentNode();
    const name = linkOf()?.name ?? '';
    const isOther = name !== '' && node?.name !== name;
    if (isOther) return null;
    const record = node?.record ?? null;
    if (record === null) return null;
    return { seq: record.seq, hash: await library.periodHash(record) };
  };

  const overview = async () => {
    const link = linkOf();
    const node = await currentNode();
    const findings = (await findingsOf()).map(findingView);
    if (node === null) {
      const empty = { node: '', name: '', connected: false, closed: -1 };
      const counts = { end: 0, record: 0, checked: 0, trustedAt: 0 };
      return { ...empty, ...counts, findings };
    }
    const { record } = node;
    return {
      node: node.address,
      name: node.name,
      connected: link?.address === node.address,
      closed: record?.start ?? -1,
      end: record?.end ?? 0,
      record: record?.seq ?? 0,
      checked: node.checked,
      trustedAt: node.trustedAt,
      findings,
    };
  };

  const noticed = (args) =>
    lock(async () => {
      const id = args?.id;
      if (typeof id !== 'string' || id.length !== KEY_ID) {
        throw coded('periods/invalid');
      }
      const options = { entity: FINDING, scope: SCOPE };
      const known = await products.read(id, options);
      if (known === null || known.data.noticed) return false;
      await products.set(FINDING, SCOPE, id, { ...known.data, noticed: true });
      return true;
    });

  const nodeCall = async (method, args = {}) => {
    const link = linkOf();
    if (link === null) throw coded('sync/offline');
    const api = await apiOf(link);
    return api[method](args);
  };

  // The device's own key signs for an administrator
  const adminApi = async () => {
    const isSigning = ADMIN_LIBRARY.every(
      (name) => typeof library?.[name] === 'function',
    );
    if (!isReady() || !isSigning) throw coded('periods/disabled');
    const link = linkOf();
    if (link === null) throw coded('sync/offline');
    const key = await signKey();
    if (key === null) throw coded('auth/required');
    return { api: await apiOf(link), key };
  };

  // The versions of the node's key this device has not signed yet; a new
  // administrator device signs them all again
  const endorse = async () => {
    const { api, key } = await adminApi();
    const history = await api.key();
    if (!Array.isArray(history?.versions) || history.versions.length === 0) {
      return { signed: 0 };
    }
    const admin = { ed25519: key.publicKey };
    const check = await library.verifyNodeKeys(history, { admin });
    let signed = 0;
    for (const { version, endorsed } of check.versions) {
      if (endorsed) continue;
      const signature = await library.endorseNodeKey(
        history,
        version,
        key.privateKey,
      );
      await api.endorse({ version, signature });
      signed++;
    }
    return { signed };
  };

  // After the node went back: it goes on from its newest record
  const restartNode = async (args) => {
    const reason = args?.reason ?? '';
    if (typeof reason !== 'string' || reason.length > MAX_REASON) {
      throw coded('periods/invalid');
    }
    const { api, key } = await adminApi();
    const [head] = await recordsOf(api, {});
    if (head === undefined) throw coded('periods/unknown');
    const hash = await library.periodHash(head);
    const { stoppedEnd } = await api.clock();
    const { restarts } = await api.restarts();
    const after = (restarts.at(-1)?.at ?? -1) + 1;
    const at = Math.max(now(), head.end, stoppedEnd, after);
    const body = { node: head.node, seq: head.seq, hash, reason, at };
    const restart = await library.signRestart(body, key.privateKey);
    await api.restart({ restart });
    return { seq: head.seq };
  };

  const confirmations = (args) => {
    const { before } = args ?? {};
    if (before !== undefined && !isSeq(before)) {
      throw coded('periods/invalid');
    }
    return nodeCall('confirmations', before === undefined ? {} : { before });
  };

  const close = () => {
    isClosed = true;
    runner.closed = true;
    if (retry !== null) timers.clear(retry);
    retry = null;
    failures.clear();
    checking.clear();
    recent.clear();
  };

  const api = {
    overview,
    findings: async () => (await findingsOf()).map(findingView),
    noticed,
    check,
    trust,
    clock: () => nodeCall('clock'),
    confirm: () => nodeCall('confirm', { time: now() }),
    endorse,
    restart: restartNode,
    confirmations,
    run: () => nodeCall('check'),
  };

  return { api, connected, refresh: runner.run, opened, close, newest };
};

export { createNodeHistory };
