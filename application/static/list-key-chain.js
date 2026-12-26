import { fail, b64u, unb64u } from './canonical.js';
import { createDirectKeys } from './direct-key-index.js';
import { chatOf } from './chat-entry.js';
import { KEY_BYTES, checkKeys, makeChatKey, openChatKey } from './list-keys.js';
import { productRecord } from './storage-schema.js';
import { storageProducts } from './storage-products.js';
import { queryPage } from './query-pages.js';
import { queueLock } from './queue-lock.js';
import { isDirectScope } from './scopes.js';

const POSITION = 'key-position';
const MATERIAL = 'list-key';
const NEWEST = Number.MAX_SAFE_INTEGER;
const NEWEST_STEPS = 16;
const DAY_MS = 86400000;
const IDLE = async () => {};
const NO_HINTS = async () => null;
const NOT_HELD = async () => '';

const positionScope = (chat) => `local:${POSITION}:${chat}`;
const keyScope = (chat) => `local:${MATERIAL}:${chat}`;

const accountsOf = (body) => body.envelopes.map((item) => [item[0], item[1]]);

const isSameAccounts = (accounts, members, numbers) =>
  accounts.length === members.length &&
  accounts.every(
    (item, i) => item[0] === members[i] && numbers.get(item[0]) === item[1],
  );

const withChange = (members, change) => {
  if (change === null) return members;
  const removed = new Set(change.remove ?? []);
  const kept = members.filter((userId) => !removed.has(userId));
  const added = (change.add ?? []).map((item) => item.userId);
  return [...new Set(kept.concat(added))].sort();
};

const createKeyChain = (options) => {
  const { storage, userId, accounts, ownState, pairOf, roster } = options;
  const { dropScope, report } = options;
  const { hintsOf = NO_HINTS, newestOf = IDLE, renew = IDLE } = options;
  const { heldOf = NOT_HELD, now = Date.now } = options;
  const products = storageProducts(storage);
  const direct = createDirectKeys(storage);
  const made = new Map();
  const breaks = new Map();
  const unsure = new Set();
  const followed = new Map();
  const rosters = new Map();
  const serial = queueLock();

  const firstOf = async (query) => {
    const page = await queryPage(storage, { ...query, limit: 1 }, {});
    return productRecord(page.items[0])?.data ?? null;
  };

  const lastBefore = (chat, seq) =>
    firstOf({
      entity: POSITION,
      scope: positionScope(chat),
      sort: '-seq',
      where: { seq: { lt: seq } },
    });

  const keyedAt = (chat, commit) =>
    firstOf({
      entity: POSITION,
      scope: positionScope(chat),
      where: { commit },
    });

  const material = async (chat, commit) => {
    const options = { entity: MATERIAL, scope: keyScope(chat) };
    const row = await products.read(commit, options);
    return row === null ? null : unb64u(row.data.key, KEY_BYTES);
  };

  const keep = (chat, commit, key) => {
    const data = { commit, key: b64u(key) };
    return products.set(MATERIAL, keyScope(chat), commit, data);
  };

  const place = (chat, position) => {
    const scope = positionScope(chat);
    if (isDirectScope(chat)) return direct.place(scope, position);
    return products.set(POSITION, scope, String(position.seq), position);
  };

  const membersOf = async (chat) => {
    const scope = chatOf(chat);
    if (scope.kind === 'direct') return scope.id.split('_').sort();
    const at = (await roster.position(chat)).roster;
    const kept = rosters.get(chat);
    if (kept?.at === at) return kept.members;
    const members = (await roster.members(chat)).toSorted();
    rosters.set(chat, { at, members });
    return members;
  };

  const isRosterAt = async (chat, seq) => {
    if (chatOf(chat).kind === 'direct') return true;
    const group = await roster.position(chat);
    const isComplete = group.problem === '' && group.newest <= group.roster;
    return isComplete && group.roster < seq;
  };

  const refusalOf = async (chat, body, seq) => {
    const isAt = await isRosterAt(chat, seq);
    if (!isAt) return '';
    const members = await membersOf(chat);
    try {
      checkKeys(body, { members });
      return '';
    } catch (error) {
      return error.code ?? 'keys/members';
    }
  };

  const pairFor = async (number) => {
    try {
      return await pairOf(number);
    } catch (error) {
      report(error);
      throw error;
    }
  };

  const declareBroken = async (chat, commit) => {
    if (isDirectScope(chat)) {
      const members = await membersOf(chat);
      const states = await statesOf(chat, members);
      const numbers = new Map(members.map((id) => [id, states.get(id).number]));
      const best = await direct.choose(positionScope(chat), members, numbers);
      if (best && best.commit !== commit) return;
    } else {
      const newest = await lastBefore(chat, NEWEST);
      if (newest && newest.commit !== commit) return;
    }
    breaks.set(chat, commit);
    renew(chat);
  };

  const openOwn = async (chat, parsed) => {
    const { header, body } = parsed;
    const isOwn = body.envelopes.some((item) => item[0] === userId);
    if (!isOwn) return false;
    const known = await material(chat, body.commit);
    if (known !== null) return false;
    const opening = { scope: chat, userId, pairOf: pairFor };
    const key = await openChatKey(body, opening).catch(() => undefined);
    if (key === undefined) return false;
    if (key === null) {
      if (header.userId !== userId) await declareBroken(chat, body.commit);
      return false;
    }
    await keep(chat, body.commit, key);
    return true;
  };

  const learnKeys = async (chat, parsed, seq) => {
    const { header, body } = parsed;
    const refused = await refusalOf(chat, body, seq);
    const { commit, broken } = body;
    const author = header.userId;
    const accounts = accountsOf(body);
    const position = { seq, kind: 'keys', commit, author, accounts };
    await place(chat, { ...position, broken, refused });
    if (made.get(chat)?.commit === commit) made.delete(chat);
    if (refused !== '') return false;
    return openOwn(chat, parsed);
  };

  const learnMembers = (chat, seq, author = '') => {
    const position = { seq, kind: 'members', commit: '', author, accounts: [] };
    return place(chat, { ...position, broken: '', refused: '' });
  };

  const given = async (chat, parsed) => {
    const refused = await refusalOf(chat, parsed.body, NEWEST);
    if (refused !== '') fail(refused);
    return openOwn(chat, parsed);
  };

  const named = async (chat, commit, seq) => {
    const keyed = await keyedAt(chat, commit);
    if (keyed === null) return { isKnown: false, material: null };
    if (keyed.seq >= seq || keyed.refused !== '') fail('entry/key');
    if (!isDirectScope(chat)) {
      const last = await lastBefore(chat, seq);
      if (last?.seq !== keyed.seq) fail('entry/key');
    }
    return { isKnown: true, material: await material(chat, commit) };
  };

  const isFollowed = (chat) => {
    const at = followed.get(chat);
    if (at === undefined || unsure.has(chat)) return false;
    return now() - at < DAY_MS;
  };

  const follow = async (chat) => {
    if (isFollowed(chat)) return;
    const hint = await hintsOf(chat);
    for (const item of hint?.members ?? []) accounts.hint(item[0], item[3]);
    const commit = hint?.key?.commit ?? '';
    const keyed = commit === '' ? null : await keyedAt(chat, commit);
    const isUnknown = commit !== '' && keyed === null;
    if (isUnknown || unsure.has(chat)) await newestOf(chat, hint?.key ?? null);
    unsure.delete(chat);
    if (hint !== null) followed.set(chat, now());
  };

  const moved = async (memberId) => {
    for (const chat of [...followed.keys()]) {
      const members = await membersOf(chat);
      if (members.includes(memberId)) followed.delete(chat);
    }
  };

  const newestKeySeq = async (chat) => {
    let seq = NEWEST;
    for (let step = 0; step < NEWEST_STEPS; step++) {
      const last = await lastBefore(chat, seq);
      if (last === null) return 0;
      if (last.kind === 'keys') return last.seq;
      seq = last.seq;
    }
    return 0;
  };

  const seqsOf = async (chat, commits) => {
    if (commits.length === 0) {
      const seq = await newestKeySeq(chat);
      return seq === 0 ? [] : [seq];
    }
    const seqs = [];
    for (const commit of commits) {
      const keyed = await keyedAt(chat, commit);
      if (keyed !== null) seqs.push(keyed.seq);
    }
    return seqs.sort((a, b) => a - b);
  };

  async function statesOf(chat, members) {
    const others = members.filter((id) => id !== userId);
    const states = await accounts.check(others, chat);
    if (members.includes(userId)) states.set(userId, await ownState());
    return states;
  }

  const freshKey = async (chat, members, numbers) => {
    if (breaks.has(chat)) return null;
    const pending = made.get(chat);
    const isPending =
      pending !== undefined &&
      isSameAccounts(pending.accounts, members, numbers);
    const current = isDirectScope(chat)
      ? await direct.choose(positionScope(chat), members, numbers)
      : null;
    let newest = current;
    if (!newest && isPending) newest = pending;
    if (!newest && !isDirectScope(chat)) {
      newest = await lastBefore(chat, NEWEST);
    }
    const isKeyed = newest?.kind === 'keys' && newest.refused === '';
    const isFresh =
      isKeyed && isSameAccounts(newest.accounts, members, numbers);
    if (!isFresh) return null;
    const key = await material(chat, newest.commit);
    return key === null ? null : { commit: newest.commit, material: key };
  };

  const makeKey = async (chat, members, states) => {
    const list = members.map((id) => {
      const state = states.get(id);
      return { userId: id, number: state.number, public: state.public };
    });
    const broken = breaks.get(chat) ?? '';
    const { body, key } = await makeChatKey(chat, list, broken);
    await keep(chat, body.commit, key);
    const accounts = accountsOf(body);
    made.set(chat, {
      kind: 'keys',
      commit: body.commit,
      accounts,
      refused: '',
    });
    breaks.delete(chat);
    return { commit: body.commit, material: key, keys: body };
  };

  const sealing = (chat, change = null) =>
    serial(async () => {
      const held = await heldOf(chat);
      if (held !== '') fail(held);
      await follow(chat);
      const members = withChange(await membersOf(chat), change);
      const states = await statesOf(chat, members);
      const numbers = new Map(members.map((id) => [id, states.get(id).number]));
      const fresh =
        change === null ? await freshKey(chat, members, numbers) : null;
      if (fresh !== null) return { ...fresh, keys: null };
      return makeKey(chat, members, states);
    });

  const refused = (chat, commit) => {
    if (made.get(chat)?.commit === commit) made.delete(chat);
    unsure.add(chat);
  };

  const forget = async (chat, keepKeys = false) => {
    made.delete(chat);
    breaks.delete(chat);
    unsure.delete(chat);
    followed.delete(chat);
    rosters.delete(chat);
    await dropScope(POSITION, positionScope(chat));
    if (!keepKeys) await dropScope(MATERIAL, keyScope(chat));
  };

  return {
    learnKeys,
    learnMembers,
    given,
    named,
    material,
    seqsOf,
    sealing,
    refused,
    moved,
    forget,
  };
};

export { createKeyChain };
