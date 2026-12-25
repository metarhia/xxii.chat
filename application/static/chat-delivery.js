import { BATCH_BYTES, entryDigest } from './chat-entry.js';
import { readEntry, wireBytes } from './chat-entry.js';
import { productId, productRecord } from './storage-schema.js';
import { storageProducts } from './storage-products.js';
import { queryPage } from './query-pages.js';
import { queueLock } from './queue-lock.js';

const ENTITY = 'chat-outbox';
const LIMIT = 64;
const MAX_WAIT = 60000;
const RETRY = ['chats/rate', 'chats/disk', 'blob/busy', 'entry/target'];
const START = { checked: 0, through: 0, before: 0 };
const STOP = Symbol('stop');

const stopped = (error) => {
  if (error !== STOP) throw error;
  return false;
};

const finalRefusal = (code) =>
  typeof code === 'string' &&
  !RETRY.includes(code) &&
  code !== 'entry/blobs' &&
  (code.startsWith('entry/') ||
    code.startsWith('keys/') ||
    ['chats/conflict', 'chats/size', 'chats/invalid'].includes(code));

const rank = ({ header }) => {
  if (header.type === 'keys') return 0;
  return header.target ? 2 : 1;
};

// The next items one append takes, by their number and their bytes
const partOf = (items, start) => {
  const part = [];
  let bytes = 0;
  for (const item of items.slice(start, start + LIMIT)) {
    bytes += wireBytes(item.text);
    if (part.length > 0 && bytes > BATCH_BYTES) break;
    part.push(item);
  }
  return part;
};

const createChatDelivery = (options) => {
  const { storage, userId, copyOf, replica, remote, nodes, heldOf } = options;
  const { verify, keyOf, pending, changed, report } = options;
  const products = storageProducts(storage);
  const jobs = new Map();
  const marks = queueLock();
  let closed = false;

  const scopeOf = (chat) => {
    if (!chat.startsWith('direct:')) return '';
    const other = remote(chat);
    if (!other) return '';
    const side = chat.endsWith(userId) ? 1 : 0;
    return `local:guest:${side}:${chat}:${replica()}:${other}`;
  };

  const read = async (scope, id) =>
    (await products.read(id, { entity: ENTITY, scope }))?.data;

  const failure = async (chat, opId) => {
    const scope = scopeOf(chat);
    if (!scope) return '';
    return (await read(scope, opId))?.code ?? '';
  };

  const waiting = async (chat, opId) => {
    const scope = scopeOf(chat);
    if (!scope) return null;
    return Boolean(await read(`${scope}:waiting`, opId));
  };

  const stop = (chat) => {
    clearTimeout(jobs.get(chat)?.timer);
    jobs.delete(chat);
  };

  const jobOf = (chat) => {
    const scope = scopeOf(chat);
    if (closed || !scope) return null;
    const known = jobs.get(chat);
    if (known?.scope === scope) return known;
    stop(chat);
    const job = { chat, scope, queue: `${scope}:waiting`, delay: 0 };
    jobs.set(chat, job);
    return job;
  };

  const check = async (job) => {
    const { chat, scope } = job;
    const held = await heldOf(chat);
    if (held || jobs.get(chat) !== job || scopeOf(chat) !== scope) throw STOP;
  };

  const save = async (job, scope, id, data) => {
    await check(job);
    return products.set(ENTITY, scope, id, data);
  };

  const drop = async (job, scope, id) => {
    await check(job);
    return storage.delete(productId(ENTITY, scope, id), {
      entity: ENTITY,
      scope,
    });
  };

  const call = async (job, method, args) => {
    await check(job);
    const { chat } = job;
    const reply = await nodes.call(chat.slice(7), `chats/${method}`, {
      chat,
      ...args,
    });
    await check(job);
    return reply;
  };

  const enqueue = async (job, opId) => {
    if (await read(job.scope, opId)) return;
    await save(job, job.queue, opId, { opId });
  };

  const offer = async ({ chat, opId }) => {
    const job = jobOf(chat);
    if (!job) return false;
    const added = await enqueue(job, opId).catch(stopped);
    if (added === false) return false;
    kick(chat);
    return true;
  };

  const ownEntry = (job, parsed) => {
    const header = parsed?.header;
    if (header?.scope !== job.chat || header.userId !== userId) return null;
    if (header.type === 'restore') return null;
    return parsed;
  };

  const checked = async (job, entry) => {
    if (!entry || entry.erased) return null;
    return ownEntry(job, await verify(job.chat, entry));
  };

  const waitingKey = async (chat, commit, deviceId) => {
    const job = jobOf(chat);
    if (!job || !commit) return null;
    const entry = await keyOf(chat, commit);
    if (!entry) return null;
    const waiting = await read(job.queue, entry.operation);
    if (!waiting) return null;
    const key = await checked(job, entry);
    if (!key || key.header.deviceId !== deviceId) return null;
    return key.body?.commit === commit ? key.text : null;
  };

  const have = async (job, items) => {
    if (!items.length) return new Set();
    const pair = async ({ header, text }) => [
      header.opId,
      await entryDigest(text),
    ];
    const ops = await Promise.all(items.map(pair));
    const reply = await call(job, 'have', { ops });
    if (!Array.isArray(reply?.ops)) throw new Error('Missing chat operations');
    return new Set(reply.ops);
  };

  const scan = async (job) => {
    const { scope, chat } = job;
    const copy = copyOf(chat);
    const saved = await read(scope, 'pass');
    const cursor = saved ?? START;
    const { checked: done } = cursor;
    let { through, before } = cursor;
    const { seq } = await copy.head();
    if (!before) {
      if (seq <= done) return false;
      through = seq;
      before = through + 1;
      await save(job, scope, 'pass', { checked: done, through, before });
    }
    const limit = Math.min(LIMIT, before - done - 1);
    const page = await copy.read({ before, limit });
    if (page.missing.length > 0) return false;
    const own = [];
    for (const entry of page.entries) {
      const parsed = await checked(job, entry);
      if (parsed) own.push(parsed);
    }
    const found = await have(job, own);
    const missing = new Map();
    for (const item of own) {
      const { opId } = item.header;
      if (found.has(opId)) continue;
      if (await read(scope, opId)) continue;
      if (await read(job.queue, opId)) continue;
      missing.set(opId, item);
    }
    if (missing.size) await send(job, missing);
    before = page.next ?? 1;
    const more = before > done + 1;
    const next = more
      ? { checked: done, through, before }
      : { ...START, checked: through };
    await save(job, scope, 'pass', next);
    return more || seq > through;
  };

  const lookup = async (job, opId) => {
    const text = pending?.(job.chat, opId);
    if (text) return ownEntry(job, readEntry(text));
    return checked(job, await copyOf(job.chat).find(opId));
  };

  const dependencies = async (job, batch) => {
    const targets = new Set();
    const keys = new Set();
    for (const { header } of batch.values()) {
      if (header.target) targets.add(header.target);
    }
    const missing = new Map();
    for (const target of targets) {
      if (batch.has(target)) continue;
      const item = await lookup(job, target);
      if (item) missing.set(target, item);
    }
    for (const { header } of [...batch.values(), ...missing.values()]) {
      if (header.key) keys.add(header.key);
    }
    const available = new Set();
    for (const item of batch.values()) {
      if (item.body?.commit) available.add(item.body.commit);
    }
    for (const commit of keys) {
      if (available.has(commit)) continue;
      const text = options.pendingKey?.(job.chat, commit);
      const key = text
        ? ownEntry(job, readEntry(text))
        : await checked(job, await keyOf(job.chat, commit));
      if (!key || key.body?.commit !== commit) continue;
      available.add(commit);
      missing.set(key.header.opId, key);
    }
    const extra = [...missing.values()];
    for (let i = 0; i < extra.length; i += LIMIT) {
      const items = extra.slice(i, i + LIMIT);
      const known = await have(job, items);
      for (const item of items) {
        const { opId } = item.header;
        if (known.has(opId)) continue;
        if (await read(job.scope, opId)) continue;
        batch.set(opId, item);
      }
    }
    return available;
  };

  const append = async (job, batch) => {
    const ops = batch.map((item) => item.text);
    try {
      const reply = await call(job, 'append', { ops });
      return reply.results;
    } catch (error) {
      if (!finalRefusal(error.code)) throw error;
      return ops.map(() => ({ status: 'refused', code: error.code }));
    }
  };

  const upload = async (job, item) => {
    await check(job);
    try {
      await options.place(job.chat, item);
    } catch (error) {
      if (error.code !== 'blob/sent') throw error;
      const known = await have(job, [item]);
      if (known.has(item.header.opId)) return true;
    }
    job.waiting = true;
    return false;
  };

  const finish = async (job, opId) => {
    await drop(job, job.queue, opId);
    changed(job.chat, opId);
  };

  async function send(job, batch) {
    const available = await dependencies(job, batch);
    const items = [...batch.values()].sort((a, b) => rank(a) - rank(b));
    let start = 0;
    while (start < items.length) {
      const part = partOf(items, start);
      start += part.length;
      const results = await append(job, part);
      for (const [index, item] of part.entries()) {
        const { opId } = item.header;
        const { status, code } = results[index] ?? {};
        if (status === 'stored' || status === 'duplicate') {
          await finish(job, opId);
          continue;
        }
        const key = item.header.key;
        const missing = code === 'entry/key' && !available.has(key);
        if (status !== 'refused' || !finalRefusal(code) || missing) {
          if (item.body?.commit) available.delete(item.body.commit);
          if (missing || code === 'entry/target') job.missing = true;
          await enqueue(job, opId);
          if (code === 'entry/blobs' && options.place) {
            if (await upload(job, item)) await finish(job, opId);
          } else {
            job.waiting = true;
          }
          continue;
        }
        await save(job, job.scope, opId, { code });
        await finish(job, opId);
      }
    }
  }

  const sendPage = async (job) => {
    const query = { entity: ENTITY, scope: job.queue, limit: LIMIT };
    const page = await queryPage(storage, { ...query, cursor: job.cursor }, {});
    const batch = new Map();
    for (const row of page.items) {
      const { id } = productRecord(row);
      const item = await lookup(job, id);
      if (item) batch.set(id, item);
      else await drop(job, job.queue, id);
    }
    if (batch.size) await send(job, batch);
    job.cursor = page.cursor ?? undefined;
    return !!job.cursor;
  };

  const mark = (chat, seq, op) =>
    marks(async () => {
      const job = jobOf(chat);
      if (!job) return;
      const known = await read(job.scope, 'mark');
      if (known?.seq >= seq) return;
      await save(job, job.scope, 'mark', { seq, op });
      kick(chat, true);
    }).catch(stopped);

  const sendMark = async (job) => {
    const known = await read(job.scope, 'mark');
    if (!known) return;
    try {
      const sent = await call(job, 'mark', { op: known.op });
      if (sent !== true) return;
    } catch (error) {
      if (error.code === 'entry/target') return;
      throw error;
    }
    await marks(async () => {
      const latest = await read(job.scope, 'mark');
      if (latest?.op === known.op) await drop(job, job.scope, 'mark');
    });
  };

  const run = async (job) => {
    await check(job);
    if (job.queued) {
      const more = await sendPage(job);
      job.queued = more || job.again;
    }
    const more = job.queued ? true : await scan(job);
    await sendMark(job);
    return more;
  };

  const step = async (job) => {
    job.running = true;
    job.again = false;
    if (job.delay) job.missing = false;
    let more = false;
    try {
      more = await run(job);
    } catch (error) {
      if (error === STOP) {
        job.delay = 0;
        return;
      }
      job.waiting = true;
      if (error.name === 'QuotaExceededError') report(error);
    } finally {
      job.running = false;
    }
    if (jobs.get(job.chat) !== job) return;
    if (!more && !job.again && !job.waiting) {
      job.delay = 0;
      return;
    }
    if (!more && !job.again) {
      job.delay = Math.min(MAX_WAIT, job.delay * 2 || 1000);
      job.waiting = false;
      job.queued = true;
    } else {
      job.delay = 0;
    }
    job.timer = setTimeout(() => step(job), job.delay);
  };

  function kick(chat, now = false) {
    const job = jobOf(chat);
    if (!job) return;
    job.queued = true;
    if (job.running) {
      job.again = true;
      return;
    }
    if (job.delay && !now && !job.missing) return;
    clearTimeout(job.timer);
    job.delay = 0;
    job.missing = false;
    job.timer = setTimeout(() => step(job), 0);
  }

  const resume = () => {
    for (const chat of [...jobs.keys()]) kick(chat, true);
  };

  const forget = async (chat) => {
    stop(chat);
    const scope = scopeOf(chat);
    if (!scope) return;
    await options.dropScope(ENTITY, scope);
    await options.dropScope(ENTITY, `${scope}:waiting`);
  };

  const reset = async (chat) => {
    stop(chat);
    const job = jobOf(chat);
    if (!job) return;
    await drop(job, job.scope, 'pass');
    await drop(job, job.scope, 'mark');
  };

  const close = () => {
    closed = true;
    for (const chat of jobs.keys()) stop(chat);
  };

  return {
    offer,
    waitingKey,
    kick,
    failure,
    waiting,
    mark,
    reset,
    resume,
    forget,
    stop,
    close,
  };
};

export { createChatDelivery };
