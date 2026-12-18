import { fail } from './canonical.js';
import { newToken, tokenHashOf, linkUrlOf } from './file-links.js';
import { checkLinkHash, MAX_LINKS } from './file-links.js';
import { targetOf } from './personal-merge.js';
import { findProductRecord, productData, productId } from './storage-schema.js';
import { productRecord } from './storage-schema.js';

const SHARED = 'shared';
const UNLINK = 'file-unlink';
const PAGE = 64;
const LATER = ['files/missing', 'chats/rate', 'blob/busy'];
const REFUSED = [
  'auth/required',
  'auth/denied',
  'auth/revoked',
  'admission/required',
  'files/invalid',
  'files/limit',
];

const isAway = (error) =>
  error?.away === true || error?.code === 'sync/offline';

const isLater = (error) => isAway(error) || LATER.includes(error?.code);

const urlOf = (token, file) =>
  linkUrlOf({
    blob: file.blob,
    token,
    key: file.key,
    details: file.details ?? '',
  });

const metaOf = (item) => {
  const meta = { ...item };
  delete meta.blob;
  delete meta.key;
  delete meta.details;
  return meta;
};

const isShown = (value) =>
  typeof value?.token === 'string' && typeof value.file?.blob === 'string';

const createShares = (options) => {
  const { personal, files, node, pending, scope, now = Date.now } = options;
  let flushing = Promise.resolve();

  const check = async (expected) => {
    const current = await scope();
    if (current !== expected) fail('personal/changed');
  };

  const remove = (hash) => {
    const target = targetOf(SHARED, hash);
    return personal.mutate({ entity: SHARED, target, gone: true });
  };

  const recordOf = async (hash) => {
    const target = targetOf(SHARED, hash);
    const { items } = await personal.query({ entity: SHARED, target });
    const value = items[0]?.value;
    return isShown(value) ? value : null;
  };

  const linked = async (hash, creating = false) => {
    const target = targetOf(SHARED, hash);
    const source = await personal.sourceOf(SHARED, target);
    const file = source?.files.file;
    if (!file) return false;
    const { chat, operation } = source.from;
    await check(chat);
    try {
      await node.link({ digest: file.blob, operation, hash });
      return true;
    } catch (error) {
      if (!REFUSED.includes(error.code)) {
        if (isLater(error)) return false;
        throw error;
      }
      if (creating || error.code === 'files/limit') {
        await check(chat);
        await remove(hash);
      }
      return fail(error.code);
    }
  };

  const create = async (entity, target) => {
    const source = await personal.sourceOf(entity, target);
    const item = source?.files.file;
    if (!item) fail('files/missing');
    const page = await personal.query({ entity: SHARED, limit: MAX_LINKS });
    if (page.items.length >= MAX_LINKS) fail('files/limit');
    const token = newToken();
    const hash = await tokenHashOf(token);
    const where = source.from.chat;
    await check(where);
    const copied = await files.copy(where, { ...item, from: source.from });
    const file = { ...metaOf(item), local: copied.local };
    const fields = { on: true, token, file, at: now() };
    await check(where);
    await personal.mutate({
      entity: SHARED,
      target: targetOf(SHARED, hash),
      fields,
    });
    const isLinked = await linked(hash, true);
    return { hash, url: urlOf(token, item), linked: isLinked };
  };

  const show = async (hash) => {
    checkLinkHash(hash);
    const record = await recordOf(hash);
    if (!record) return null;
    const isLinked = await linked(hash);
    return { hash, url: urlOf(record.token, record.file), linked: isLinked };
  };

  const page = async (after) => {
    const asked = { entity: SHARED, limit: PAGE };
    if (after) asked.after = after;
    return personal.query(asked);
  };

  const viewOf = ({ id, value }) => ({
    hash: id.slice(SHARED.length + 1),
    name: value.file.name,
    blob: value.file.blob,
    url: urlOf(value.token, value.file),
    at: value.at,
  });

  const list = async (after = '') => {
    const { items, next } = await page(after);
    const shown = items.filter(({ value }) => isShown(value));
    return { links: shown.map(viewOf), next };
  };

  const pass = async (requested) => {
    let cursor = '';
    let removed = true;
    const where = await scope();
    do {
      const { hashes, next } = await pending.list(cursor);
      for (const hash of hashes) {
        await check(where);
        const done = await node.unlink({ hash }).then(
          () => true,
          (error) => (isAway(error) ? null : false),
        );
        if (done === null) return false;
        if (hash === requested) removed = done;
        await check(where);
        if (done) await pending.remove(hash);
      }
      cursor = next;
    } while (cursor);
    return removed;
  };

  const flush = (hash) => {
    const run = () => pass(hash);
    flushing = flushing.then(run, run);
    return flushing;
  };

  const withdraw = async (hash) => {
    checkLinkHash(hash);
    const where = await scope();
    await pending.add(hash);
    await check(where);
    await remove(hash);
    return flush(hash);
  };

  const linksOf = async (blob) => {
    const found = [];
    let after = '';
    do {
      const { links, next } = await list(after);
      for (const one of links) if (one.blob === blob) found.push(one);
      after = next ?? '';
    } while (after);
    return found;
  };

  const withdrawFile = async (blob) => {
    const found = await linksOf(blob);
    for (const { hash } of found) await withdraw(hash);
    return found.length;
  };

  const blobOf = async (entity, target) => {
    const source = await personal.sourceOf(entity, target);
    return source?.files.file?.blob ?? '';
  };

  const api = { create, show, list, withdraw, withdrawFile, linksOf };
  return { ...api, blobOf, flush };
};

const createPending = ({ storage, scope }) => {
  const options = async () => ({
    entity: UNLINK,
    scope: await scope(),
    sync: 'local',
  });
  const add = async (hash) => {
    const where = await options();
    const id = productId(UNLINK, where.scope, hash);
    return storage.set(id, productData(UNLINK, hash, { hash }), where);
  };
  const remove = async (hash) => {
    const where = await options();
    const found = await findProductRecord(storage, hash, where);
    if (!found) return false;
    const revision = found.revision;
    await storage.delete(found.recordId, { ...where, revision });
    return true;
  };
  const list = async (cursor = '') => {
    const where = await options();
    const query = { entity: UNLINK, scope: where.scope, limit: PAGE };
    if (cursor) query.cursor = cursor;
    const page = await storage.query(query);
    const records = page.items.map(productRecord).filter(Boolean);
    const hashes = records.map((record) => record.data.hash);
    return { hashes, next: page.cursor ?? '' };
  };
  return { add, remove, list };
};

export { createShares, createPending };
