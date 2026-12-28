import { b64u, coded, codeOf, fail, isHex, unb64u } from './canonical.js';
import { createEntryReader, readEntry } from './chat-entry.js';
import { verifyListEntry } from './chat-entry.js';
import { chatOf, checkBody, isChat } from './chat-entry.js';
import { isListed, isRostered } from './chat-entry.js';
import { MODES, WRITERS, chatIdOf } from './chat-entry.js';
import { KINDS, isTargetOf } from './chat-entry.js';
import { MAX_FILES, filesOf } from './chat-entry.js';
import { createChatDelivery } from './chat-delivery.js';
import { createChatOutbox } from './chat-outbox.js';
import { isRandomId, isUserId, randomId } from './ids.js';
import { randomBytes } from './suite.js';
import { queueLock } from './queue-lock.js';
import { checkRelay, createRelayUnit } from './relay-unit.js';
import { queryPage } from './query-pages.js';
import { productRecord } from './storage-schema.js';
import { storageProducts } from './storage-products.js';
import { createChatChanges, SWEEP_MS } from './chat-changes.js';
import { createChatRoster, isClosedGroup } from './chat-roster.js';
import { MEMBER_PAGE } from './chat-roster.js';
import { createKeyChain } from './list-key-chain.js';
import { createChatVerify } from './chat-verify.js';
import { createChatHeads, emptyHead, headView } from './chat-heads.js';
import { createChatPages, PAGE } from './chat-pages.js';
import { deviceOf } from './account-list.js';
import { createChatHistory } from './chat-history.js';
import { createChatOrder } from './chat-order.js';
import { createChatProfiles } from './chat-profiles.js';
import { createChatRequests } from './chat-requests.js';
import { createChatFollowing } from './chat-following.js';
import { isDirectScope } from './scopes.js';

const LOG = 'chat-entry';
const HEAD = 'chat-head';
const OUTBOX = 'chat-outbox';
const WATCH_MS = 10 * 60 * 1000;
const UNSENT = ['keys'];
const ATTACHING = ['message', 'about'];
const QUIET = [
  'sync/offline',
  'auth/required',
  'chat/locked',
  'chat/request',
  'chat/blocked',
  'keys/none',
  'chat/founding',
  'chat/unfounded',
];
const SCAN_PAGE = 128;
const MAX_DELAY = 60 * 1000;
const MAX_ASKED = 4096;
const SALT_BYTES = 16;
const FOLLOW_MS = 1000;
const MAX_FOLLOW_MS = 60 * 1000;
const MAX_RETRIES = 256;
const TEMPORARY = ['', 'ETIMEOUT', 'chats/rate'];
const UNRECOVERED = [
  'chats/forbidden',
  'chats/unknown',
  'chat/request',
  'chat/founding',
  'chat/unfounded',
];

const createChatLists = (options) => {
  const { storage, broadcast, client, account, signer } = options;
  const { files, report = () => {} } = options;
  const { changed = () => {} } = options;
  const { accounts, pairOf } = options;
  const { recordOf = async () => null } = options;
  const { blockOf = async () => '', remote = () => '' } = options;
  const { ownProfile = async () => null } = options;
  const { requests: askers = null } = options;
  const { personalHead = () => {} } = options;
  const { following = null } = options;
  const { nodeName = async () => '' } = options;

  const products = storageProducts(storage);
  const parsedOf = createEntryReader();

  let active = null;
  // The storage of the node, from the description it signed: copies of
  // another storage are kept apart
  let node = '';

  // The locks of a chat and their order, for all modules of the unit:
  // - `writes` (W): storing what the node gave, and `forget`;
  // - `groups` (G): the roster; `states` (S): states of targets;
  //   `heads` (H): the head. Under W the others may be taken; G, S and
  //   H take no other lock.
  // - Under W, G, S or H nothing calls the node, waits for a
  //   task of `once` or for another chat. What needs the node is done
  //   before the lock or after it, or starts without being awaited.
  // The storage's own lock is held only within one of its calls.
  const lockOf = (locks, key) => {
    let lock = locks.get(key);
    if (lock === undefined) {
      lock = queueLock();
      locks.set(key, lock);
    }
    return lock;
  };

  const once = (current, key, task) => {
    const running = current.inflight.get(key);
    if (running !== undefined) return running;
    const started = task().finally(() => {
      if (current.inflight.get(key) === started) current.inflight.delete(key);
    });
    current.inflight.set(key, started);
    return started;
  };

  const session = () => {
    if (active === null || active.closed) fail('auth/required');
    return active;
  };

  const copyOf = (chat) => storage.entryCopy(LOG, chat, node);

  const headScope = (current) => `local:${HEAD}:${current.userId}`;

  const dropRecord = products.delete;

  const readHead = async (current, chat) => {
    const row = await products.read(chat, {
      entity: HEAD,
      scope: headScope(current),
    });
    return row === null ? emptyHead(chat) : row.data;
  };

  const changeHead = (current, chat, change) =>
    lockOf(
      current.heads,
      chat,
    )(async () => {
      const head = await readHead(current, chat);
      const next = change(head);
      if (next === head || current.closed) return head;
      await products.set(HEAD, headScope(current), chat, next);
      if (next.peer > (head.peer ?? 0) && isDirectScope(chat)) {
        pruneReceipts(current, chat);
      }
      const isMoved = next.seq !== head.seq || next.stored !== head.stored;
      if (isMoved) changed(chat);
      return next;
    });

  // A chat made here is on the node once its founding is stored there:
  // until then only that `append` goes and the device shows what it has
  const foundingOf = (current, method, args) => {
    const isChat = typeof args?.chat === 'string';
    if (method === 'append' || !isChat) return '';
    return current.outbox.foundingOf(args.chat);
  };

  const call = async (current, method, args) => {
    const server = client();
    if (!server?.active) throw coded('sync/offline');
    if (!isAllowedCall(current, method, args)) throw coded('chat/request');
    const founding = foundingOf(current, method, args);
    if (founding !== '') throw coded(founding);
    const api = await current.unit(server);
    if (method === 'append' && isDirectScope(args.chat)) {
      const held = await blockOf(args.chat);
      if (held) fail(held);
    }
    const check = () => {
      if (current.closed) fail('chat/locked');
      checkRelay(client, server);
    };
    check();
    const result = await api[method](args).catch((error) => {
      check();
      throw error;
    });
    check();
    return result;
  };

  const isOnline = () => client()?.active === true;

  const guard = (current) => {
    const server = client();
    const replica = node;
    return async () => {
      const owner = await account();
      checkRelay(client, server);
      const same =
        owner?.userId === current.userId && owner.deviceId === current.deviceId;
      if (!same || current !== active || current.closed || replica !== node) {
        fail('chat/locked');
      }
    };
  };

  const epochOf = (current, chat) => current.epochs.get(chat) ?? 0;

  // Loads that began before `forget` of their chat write nothing
  const writing = (current, chat, epoch, task) =>
    lockOf(
      current.writes,
      chat,
    )(async () => {
      if (current.closed || epochOf(current, chat) !== epoch) return null;
      return task();
    });

  const quietly = (task) =>
    task.catch((error) => {
      if (!QUIET.includes(codeOf(error))) report(error);
      return false;
    });

  const readWindow = (chat, range) => copyOf(chat).read(range);

  const storedAt = async (chat, seq) => {
    const range = { after: seq - 1, limit: 1 };
    const found = (await readWindow(chat, range)).entries[0];
    return found?.seq === seq ? found : null;
  };

  const eachHead = async function* (current) {
    for await (const row of products.scan(HEAD, headScope(current))) {
      if (row !== null) yield row.data;
    }
  };

  const dropScope = async (entity, scope) => {
    const query = { entity, scope, limit: SCAN_PAGE };
    for (;;) {
      const page = await queryPage(storage, query, {});
      let dropped = 0;
      for (const item of page.items) {
        const row = productRecord(item);
        if (row === null) continue;
        if (await dropRecord(entity, scope, row.id)) dropped++;
      }
      if (page.items.length < SCAN_PAGE || dropped === 0) return;
    }
  };

  const isWatched = (current, chat) => {
    const at = current.watched.get(chat);
    if (at === undefined) return false;
    if (at === null || Date.now() - at < WATCH_MS) return true;
    current.watched.delete(chat);
    return false;
  };

  const changes = createChatChanges({
    storage,
    products,
    report,
    lockOf,
    copyOf,
    dropRecord,
    dropScope,
    parsedOf,
    checkEntry,
    openBody,
    leadsAt,
  });
  const { readState, stateLock, learnChanges } = changes;
  const { refusedOf, keepAllowed, pinnedStates, sweepDue } = changes;

  const askOnce = async (current, key, ask) => {
    const { asked } = current;
    if (asked.has(key)) return null;
    if (asked.size >= MAX_ASKED) asked.clear();
    asked.add(key);
    try {
      return await ask();
    } catch (error) {
      asked.delete(key);
      throw error;
    }
  };

  const roster = createChatRoster({
    storage,
    products,
    lockOf,
    once,
    session,
    changed,
    call,
    isOnline,
    quietly,
    readHead,
    changeHead,
    storedAt,
    dropRecord,
    dropScope,
    epochOf,
    parsedOf,
    checkEntry,
    openBody,
    verifiedAt,
    fetchFound,
    tell,
    files,
    notedMembers,
    rostered: (current, chat) => current.outbox?.wake(chat),
  });
  const { readGroup, memberPage, joinedAt } = roster;
  const { learnGroup, noteRoster, catchUpRoster, repairLater } = roster;
  const { groupSummary, listMembers } = roster;

  const isOpen = async () => 'open';
  const requests =
    askers === null
      ? { stateOf: isOpen, isHeld: () => false, isAllowed: () => true }
      : createChatRequests({
          ...askers,
          learnBy: roster.learnBy,
          storedAt,
          changeHead,
        });

  function isAllowedCall(current, method, args) {
    return requests.isAllowed(current, method, args);
  }

  const receipts = (current, chat) =>
    `local:delivered:${current.userId}:${chat}`;

  const dropReceipt = (current, chat, opId) =>
    products.drop(OUTBOX, receipts(current, chat), opId);

  function pruneReceipts(current, chat) {
    const epoch = epochOf(current, chat);
    const task = writing(current, chat, epoch, async () => {
      const { peer } = await readHead(current, chat);
      if (!peer || current.closed) return;
      const scope = receipts(current, chat);
      const copy = copyOf(chat);
      for await (const row of products.scan(OUTBOX, scope)) {
        if (current.closed) return;
        if (!row) continue;
        const entry = await copy.find(row.id);
        if (current.closed) return;
        if (entry && entry.seq <= peer) {
          await dropReceipt(current, chat, row.id);
        }
      }
    });
    quietly(task);
  }

  const isDelivered = async (current, item) => {
    if (item.deviceId !== current.deviceId) return false;
    if (!isDirectScope(item.chat)) return false;
    const scope = receipts(current, item.chat);
    const row = await products.read(item.opId, { entity: OUTBOX, scope });
    return row !== null;
  };

  const verify = createChatVerify({
    isDelivered,
    parsedOf,
    report,
    once,
    isOnline,
    quietly,
    copyOf,
    joinedAt,
    fetchFound,
    tell,
    call,
    accountOf,
  });
  const { verifyItems, pendingOf, countInto, countNew } = verify;
  const { reopen } = verify;

  const heads = createChatHeads({
    broadcast,
    report,
    session,
    call,
    quietly,
    readHead,
    changeHead,
    eachHead,
    readWindow,
    entryAt,
    isClosedGroup,
    groupSummary,
    noteRoster,
    repairLater,
    pendingOf,
    pendingChanges,
    verifyItems,
    stateOf: requests.stateOf,
  });
  const { summary, mark, onMark, nodeHead, learnHead, learnComments } = heads;

  const pages = createChatPages({
    files,
    report,
    once,
    session,
    call,
    isOnline,
    quietly,
    copyOf,
    readWindow,
    storedAt,
    epochOf,
    writing,
    readHead,
    changeHead,
    eachHead,
    tell,
    follow: followChat,
    dropReceipt,
    nodeHead,
    learnComments,
    learnGroup,
    checkEntry,
    guard,
    fetchKeys: verify.fetchKeys,
    verifyItems,
    pendingOf,
    countInto,
    countNew,
    readState,
    learnChanges: learnEntered,
    refusedOf,
    keepAllowed,
    pinnedStates,
  });
  const { loadPage, loadStored, confirmWaiting, refreshNewest } = pages;

  function pendingChanges(current, chat, items) {
    return pages.pendingChanges(current, chat, items);
  }

  const profiles = createChatProfiles({
    session,
    parsedOf,
    readState,
    broadcast,
    isOnline,
    quietly,
    fetchFound,
    verifiedAt,
    openBody: verify.openBody,
    files,
    ownProfile,
  });

  async function learnEntered(current, chat, entries) {
    if (current.storageOnly) return [];
    const targets = await learnChanges(current, chat, entries);
    await profiles.learn(current, chat, entries);
    return targets;
  }
  const { page, pins, search, listFiles } = pages;

  const follows = createChatFollowing({
    session,
    call,
    isOnline,
    quietly,
    askOnce,
    fetchFound,
    learnGroup,
    learnAndFollow: learnItem,
    isWatched,
    readGroup,
    readHead,
    groupSummary,
    following,
  });

  // The modules call each other in a circle through these: verifying an
  // entry can fetch and verify others first (the roster, the about, an
  // author, a key), and what was learned is told to the tabs
  function checkEntry(current, chat, entry) {
    return verify.checkEntry(current, chat, entry);
  }

  function openBody(current, chat, parsed, missing, seq) {
    return verify.openBody(current, chat, parsed, missing, seq);
  }

  function leadsAt(chat, userId, seq) {
    return roster.leadsAt(chat, userId, seq);
  }

  async function fetchFound(current, chat, method, args) {
    if (args.commits && isClosedGroup(chat)) {
      const group = await readGroup(chat);
      if (group.roster === 0 && group.newest === 0) {
        const page = await pages.fetchFound(current, chat, 'roster', { chat });
        await learnGroup(current, chat, page.entries);
      }
    }
    return pages.fetchFound(current, chat, method, args);
  }

  function entryAt(current, chat, seq) {
    return pages.entryAt(current, chat, seq);
  }

  function verifiedAt(current, chat, seq) {
    return pages.verifiedAt(current, chat, seq);
  }

  function tell(current, chat, seqs = [], targets = []) {
    heads.tell(current, chat, seqs, targets);
  }

  function notedMembers(chat, seq) {
    const chain = active?.chain ?? null;
    if (chain === null) return null;
    return chain.learnMembers(chat, seq);
  }

  async function accountOf(current, userId, isFresh, scope) {
    if (userId === current.userId) return (await signer()).state;
    const kept = accounts.stateOf(userId);
    const named = `${userId} ${kept?.head ?? ''}`;
    if (isFresh && !current.reread.has(named)) {
      current.reread.add(named);
      accounts.hint(userId, '');
    }
    try {
      const states = await accounts.check([userId], scope);
      return states.get(userId) ?? null;
    } catch (error) {
      if (!codeOf(error).startsWith('account/')) throw error;
      return null;
    }
  }

  const accountMoved = async (userId, head) => {
    accounts.hint(userId, head);
    const chain = active?.chain ?? null;
    if (chain !== null) await chain.moved(userId);
  };

  const memberIdsOf = async (chat) => {
    const ids = [];
    let after = '';
    do {
      const page = await memberPage(chat, after, MEMBER_PAGE);
      for (const item of page.items) ids.push(item.userId);
      after = page.next;
    } while (after !== null);
    return ids;
  };

  const rosterPosition = async (chat) => {
    const { roster: seq, newest, problem } = await readGroup(chat);
    return { roster: seq, newest, problem };
  };

  const keyChainOf = (current) =>
    createKeyChain({
      storage,
      userId: current.userId,
      accounts,
      ownState: async () => (await signer()).state,
      pairOf,
      roster: { members: memberIdsOf, position: rosterPosition },
      hintsOf: (chat) => verify.keyHints(current, chat),
      newestOf: (chat, key) => verify.learnNewest(current, chat, key),
      renew: (chat) => quietly(current.outbox.renew(chat)),
      heldOf: blockOf,
      dropScope,
      report,
    });

  const verifiedRoster = async (chat) => {
    const { roster: verified, problem } = await readGroup(chat);
    if (verified === 0 && problem !== '') fail(problem);
    return verified;
  };

  // The founding may be on the node while its read back failed: then the
  // device has no number of the newest roster and asks for the entries
  const readRoster = async (current, chat, newest) => {
    if (newest > 0) {
      await noteRoster(current, chat, newest);
    } else {
      const asked = fetchFound(current, chat, 'roster', { chat });
      const reply = await quietly(asked);
      if (reply !== false) await learnGroup(current, chat, reply.entries);
    }
    await catchUpRoster(current, chat);
  };

  // The node tells the role, or stores the founding, before the device has
  // verified the roster. A change or a key made without the roster is
  // refused for good, so it waits for the walk
  const rosterOf = async (current, chat) => {
    const known = await verifiedRoster(chat);
    if (known > 0) return known;
    const { roster: newest, removed } = await readHead(current, chat);
    if (removed) fail('chats/forbidden');
    if (!isOnline()) fail('sync/offline');
    await readRoster(current, chat, newest);
    const verified = await verifiedRoster(chat);
    if (verified === 0) fail('sync/offline');
    return verified;
  };

  const listKeysOf = (current, chat) => ({
    sealing: async (change) => {
      if (isRostered(chat)) await rosterOf(current, chat);
      return current.chain.sealing(chat, change);
    },
    refused: (commit) => current.chain.refused(chat, commit),
    material: (commit) => current.chain.material(chat, commit),
  });

  const checkFiles = (list) => {
    const isList = Array.isArray(list) && list.length <= MAX_FILES;
    const isLocal = (file) => typeof file?.local === 'string';
    if (!isList || !list.every(isLocal)) fail('chat/files');
  };

  const opIdOf = (type, body) => {
    if (type !== 'call') return randomId();
    if (!isRandomId(body.call)) fail('chat/invalid');
    return body.call;
  };

  const notBeforeOf = (type, delay) => {
    if (delay === undefined) return 0;
    const isDelay = Number.isSafeInteger(delay) && delay >= 0;
    if (!isDelay || delay > MAX_DELAY || type !== 'delete') {
      fail('chat/invalid');
    }
    return Date.now() + delay;
  };

  const checkUnblocked = async (chat) => {
    const code = await blockOf(chat);
    if (code === 'chat/blocked') fail(code);
  };

  // `members` is checked with a stand-in `prior`; the outbox sets it. A
  // `founding` goes with the first `members` entry of a chat only
  const sentBody = (type, body) => {
    if (type !== 'members') {
      checkBody(type, body);
      return body;
    }
    const sent = { add: body?.add, remove: body?.remove };
    if (body?.founding !== undefined) sent.founding = body.founding;
    checkBody(type, { prior: 0, ...sent });
    return sent;
  };

  // A kept picture is held again: the new entry seals and uploads it as
  // its own file
  const keptCopy = async (current, chat, picture) => {
    const { about } = await readHead(current, chat);
    const named =
      about === null ? picture : { ...picture, operation: about.op };
    return files.copy(chat, named);
  };

  const send = async (args) => {
    const current = session();
    const { chat, type, target = '', body, files: given = [] } = args ?? {};
    const { delay } = args ?? {};
    const scope = chatOf(chat);
    const isKnown = KINDS[scope.kind].includes(type);
    if (!isKnown || UNSENT.includes(type)) fail('chat/type');
    if (!isTargetOf(type, target)) fail('chat/target');
    const sent = sentBody(type, body);
    checkFiles(given);
    if (given.length > 0 && !ATTACHING.includes(type)) fail('chat/files');
    const isKept = type === 'about' && body.picture !== undefined;
    const pictures = given.length + (isKept ? 1 : 0);
    if (type === 'about' && pictures > 1) fail('chat/files');
    let notBefore = notBeforeOf(type, delay);
    if (remote(chat)) {
      if (type === 'restore') fail('entry/type');
      if (type === 'delete') notBefore = Math.max(notBefore, Date.now() + 7000);
    }
    const opId = opIdOf(type, body);
    const { deviceId } = current;
    await checkUnblocked(chat);
    const kept = isKept ? [await keptCopy(current, chat, body.picture)] : [];
    const held = given.concat(kept);
    const input = {
      opId,
      chat,
      type,
      target,
      body: sent,
      files: held,
      deviceId,
      notBefore,
    };
    if (held.length > 0) await files.claim(chat, opId, held);
    try {
      await current.outbox.add(input);
    } catch (error) {
      if (held.length > 0) await files.release(chat, opId, held);
      throw error;
    }
    if (type === 'message') profiles.afterOwn(current, chat);
    return { opId };
  };

  // A new chat: its id comes from the founding, whose salt is new, and its
  // first `members` entry names the own account as owner
  const found = async (args) => {
    const { userId } = session();
    const { mode, writers } = args ?? {};
    const isKind = MODES.includes(mode) && WRITERS.includes(writers);
    const isClosedFeed = mode === 'closed' && writers === 'leaders';
    if (!isKind || isClosedFeed) fail('chat/invalid');
    const salt = b64u(randomBytes(SALT_BYTES));
    const founding = { mode, writers, founder: userId, salt };
    const chat = `chat:${mode}:${await chatIdOf(founding)}`;
    const add = [{ userId, role: 'owner' }];
    const body = { add, remove: [], founding };
    await send({ chat, type: 'members', body });
    return { chat };
  };

  const cancel = async (args) => {
    const current = session();
    const { chat, opId } = args ?? {};
    chatOf(chat);
    if (!isRandomId(opId)) fail('chat/invalid');
    const cancelled = await current.outbox.cancel(chat, opId);
    if (cancelled && isDirectScope(chat)) {
      await dropReceipt(current, chat, opId);
    }
    return cancelled;
  };

  const retry = async (args) => {
    const current = session();
    const { chat, opId } = args ?? {};
    chatOf(chat);
    if (!isRandomId(opId)) fail('chat/invalid');
    return current.outbox.retry(chat, opId);
  };

  // Each part under its own lock, one at a time, the head last: after a
  // crash the chat is still listed and `forget` removes the rest
  const forgetChat = async (current, chat, replacing = false) => {
    if (!replacing) await current.outbox.forget(chat);
    profiles.forget(current, chat);
    if (isDirectScope(chat)) {
      if (replacing) await current.delivery?.reset(chat);
      else await current.delivery?.forget(chat);
      await current.history.forget(chat);
      const scope = current.order.scopeOf(chat);
      await dropScope('chat-author', scope);
      await dropScope('chat-order', scope);
      await dropScope('chat-change', scope);
      if (!replacing) await dropScope(OUTBOX, receipts(current, chat));
    }
    await stateLock(current, chat)(() => changes.forget(chat));
    await lockOf(current.groups, chat)(() => roster.forget(current, chat));
    await current.chain.forget(chat, replacing);
    if (!replacing) current.watched.delete(chat);
    current.unopened.delete(chat);
    await lockOf(
      current.heads,
      chat,
    )(async () => {
      await copyOf(chat).remove();
      const scope = headScope(current);
      if (replacing) {
        await products.set(HEAD, scope, chat, emptyHead(chat));
        return;
      }
      await products.delete(HEAD, scope, chat);
    });
  };

  // Loads and walks that began before write nothing; files go outside the
  // locks, which pages and events of the chat need
  const forget = async (args) => {
    const current = session();
    const { chat } = args ?? {};
    chatOf(chat);
    current.epochs.set(chat, epochOf(current, chat) + 1);
    await files.forget(chat);
    const writes = lockOf(current.writes, chat);
    await writes(() => forgetChat(current, chat));
    current.inflight.delete(`summary ${chat}`);
    current.asked.delete(`role ${chat}`);
    current.requests.delete(chat);
    if (current.shown.delete(chat)) quietly(requestsChanged());
    const head = headView(emptyHead(chat));
    const event = { chat, head, seqs: [], targets: [], pending: [] };
    broadcast('chat/changed', event);
    return true;
  };

  // Following loads the page after the copy, or the newest page of a chat
  // that is open or small; a gap far back is loaded on demand
  const nextLoad = (current, chat, head) => {
    const gap = head.seq - head.stored;
    if (gap <= 0 || head.problem !== '') return null;
    if (head.stored > 0 && gap <= PAGE) {
      return { after: head.stored, limit: PAGE };
    }
    const isSmall = head.stored === 0 && gap <= PAGE;
    const isLoaded = isSmall || isWatched(current, chat);
    return isLoaded ? { limit: PAGE } : null;
  };

  // The head is compared again after each load: a read that began before
  // a push does not end the pass. True when the copy caught up
  const followPass = async (current, chat, pass) => {
    for (;;) {
      pass.again = false;
      const head = await readHead(current, chat);
      const args = current.closed ? null : nextLoad(current, chat, head);
      if (args === null && !pass.again) return true;
      if (args === null) continue;
      await quietly(loadPage(current, chat, args));
      const { stored } = await readHead(current, chat);
      if (stored <= head.stored && !pass.again) return false;
    }
  };

  // A pass without progress is tried again while online, up to a minute
  // apart, for a bounded number of chats; the next head brings the others
  const retryFollow = (current, chat, isDone) => {
    const known = current.retries.get(chat);
    if (known !== undefined) clearTimeout(known.timer);
    if (isDone || current.closed || !isOnline()) {
      current.retries.delete(chat);
      return;
    }
    const isFull = current.retries.size >= MAX_RETRIES;
    if (known === undefined && isFull) return;
    const longer = Math.min((known?.delay ?? 0) * 2, MAX_FOLLOW_MS);
    const delay = Math.max(longer, FOLLOW_MS);
    const again = () => quietly(followChat(current, chat));
    current.retries.set(chat, { delay, timer: setTimeout(again, delay) });
  };

  // One pass per chat: a head that comes during a pass makes it go on
  const follow = (current, chat) => {
    if (requests.isHeld(current, chat)) return Promise.resolve(true);
    const running = current.follows.get(chat);
    if (running !== undefined) {
      running.again = true;
      return running.done;
    }
    const pass = { again: false, done: null };
    pass.done = followPass(current, chat, pass)
      .then((isDone) => retryFollow(current, chat, isDone))
      .finally(() => current.follows.delete(chat));
    current.follows.set(chat, pass);
    return pass.done;
  };

  function followChat(current, chat) {
    return follow(current, chat);
  }

  // A group whose role the device does not know asks the node for its head
  // once per subscription, then loads its newest page whatever the gap
  const learnRole = async (current, chat) => {
    if (!isOnline()) return;
    const ask = () => call(current, 'heads', { after: chat.slice(0, -1) });
    const reply = await askOnce(current, `role ${chat}`, ask);
    if (reply === null) return;
    const item = reply.items.find((found) => found.chat === chat);
    if (item === undefined) return;
    const { head, isChanged, state } = await learnHead(current, item);
    if (head.role !== null && state === 'open') {
      await quietly(loadPage(current, chat, { limit: PAGE }));
      await follow(current, chat);
    }
    if (isChanged && state !== 'over') tell(current, chat);
  };

  // The node's push names no role: a group without one asks for it
  const learnAndFollow = async (current, item) => {
    const { chat } = item;
    const { head, isChanged, state } = await learnHead(current, item);
    if (isDirectScope(chat)) {
      await current.history.add(chat, head.seq, head.problem);
      if (!head.problem) current.delivery?.kick(chat);
      if (!current.storageOnly && isWatched(current, chat)) {
        await follow(current, chat);
      }
      if (isChanged) tell(current, chat);
      return;
    }
    if (current.storageOnly) return;
    const isGroup = isRostered(chat) && item.role === undefined;
    const isKept = await follows.isKept(current, chat, head);
    if (isGroup && head.role === null) await learnRole(current, chat);
    else if (state === 'open' && isKept) await follow(current, chat);
    if (isChanged && state !== 'over') tell(current, chat);
  };

  function learnItem(current, item) {
    return learnAndFollow(current, item);
  }

  // An accepted request, or one whose adder became a contact, is read as
  // any other group, and a request beyond the limit takes its place. The
  // cost grows with the held groups
  async function requestsChanged() {
    const current = active;
    if (current === null || current.closed) return;
    for (const chat of [...current.requests.keys()]) {
      const isShown = current.shown.has(chat);
      const head = await readHead(current, chat);
      const state = await requests.stateOf(current, head, true);
      if (state === 'open') {
        if (head.roster > 0) await noteRoster(current, chat, head.roster);
        quietly(catchUpRoster(current, chat));
        quietly(follow(current, chat));
      }
      const isTold = state === 'open' || (state === 'request' && !isShown);
      if (isTold) tell(current, chat);
    }
  }

  // The personal list's head goes to its own copy
  const onHead = (current) => (data) => {
    if (current.closed || typeof data?.chat !== 'string') return;
    if (data.chat === `personal:${current.userId}`) {
      personalHead(data);
      return;
    }
    const item = { chat: data.chat, head: data, read: null };
    quietly(learnAndFollow(current, item));
  };

  const walkHeads = async (current) => {
    let after;
    do {
      const reply = await call(current, 'heads', { after });
      for (const item of reply.items) await learnAndFollow(current, item);
      after = reply.next ?? undefined;
    } while (after !== undefined && !current.closed);
  };

  const copiesChanged = async () => {
    const current = active;
    if (current === null) return;
    for (const chat of [...current.unopened.keys()]) reopen(current, chat);
  };

  const historyOf = (current) => {
    const replica = node;
    const activeHere = () =>
      current === active &&
      !current.closed &&
      current.connected === client() &&
      isOnline() &&
      node === replica;
    return createChatHistory({
      storage,
      replica,
      userId: current.userId,
      active: activeHere,
      busy: () => current.busy > 0 || current.inflight.size > 0,
      load: (chat, args) => pages.historyPage(current, chat, args),
      notify: (status) => broadcast('chat/progress', status),
      report,
    });
  };

  const subscribe = async (current) => {
    const replica = await nodeName();
    if (current.closed) return;
    if (node !== replica) {
      node = replica;
      current.history.close();
      current.history = historyOf(current);
      current.order = createChatOrder(storage, node);
      current.profiles.clear();
    }
    await call(current, 'subscribe', {});
    current.connected = client();
    current.askedKeys = new Set();
    current.asked = new Set();
    if (!current.storageOnly) current.outbox.reconnected();
    current.delivery?.resume();
    await copiesChanged();
    await walkHeads(current);
    if (current.storageOnly) return;
    const watched = [...current.watched.keys()].filter((chat) =>
      isWatched(current, chat),
    );
    await follows.followed(current, watched);
    await follows.followed(current);
    await confirmWaiting(current);
  };

  // A subscription that breaks off while connected is made again, up to a
  // minute apart; a refusal waits for the next connection
  const retrySubscribe = (current, code, last) => {
    const isTemporary = TEMPORARY.includes(code);
    if (!isTemporary || current.closed || !isOnline()) return;
    const longer = Math.min((last?.delay ?? 0) * 2, MAX_FOLLOW_MS);
    const delay = Math.max(longer, FOLLOW_MS);
    const again = () => quietly(reconnected());
    clearTimeout(current.resubscribe?.timer);
    current.resubscribe = { delay, timer: setTimeout(again, delay) };
  };

  async function reconnected() {
    const current = active;
    if (current === null || current.closed || !isOnline()) return;
    const last = current.resubscribe;
    clearTimeout(last?.timer);
    current.resubscribe = null;
    try {
      await subscribe(current);
    } catch (error) {
      retrySubscribe(current, codeOf(error), last);
      throw error;
    }
  }

  const recoverChat = async (current, local, progress, save, check) => {
    const { chat } = local;
    const epoch = epochOf(current, chat);
    const copy = copyOf(chat);
    const { deviceId, outbox } = current;
    let state = null;
    const parse = async (entry) => {
      try {
        const parsed = parsedOf(entry);
        if (parsed.header.userId !== current.userId) return null;
        if (!remote(chat) && parsed.header.deviceId !== deviceId) return null;
        state ??= (await signer()).state;
        await verifyListEntry(parsed, state, entry.period);
        return parsed;
      } catch (error) {
        if (codeOf(error).startsWith('entry/')) return null;
        throw error;
      }
    };
    const read = (known) => call(current, 'read', { chat, known, limit: 1 });
    const find = async (ops) =>
      (await call(current, 'find', { chat, ops })).entries;
    const before = progress.chat === chat ? progress.before : undefined;
    const replacing = await outbox.recover({
      chat,
      copy,
      head: local,
      deviceId,
      parse,
      read,
      find,
      check,
      before,
      save: (before) => save({ ...progress, chat, before }),
    });
    check();
    if (epoch !== epochOf(current, chat)) return;
    if (!replacing) {
      await changeHead(current, chat, (head) =>
        head.problem ? { ...head, problem: '' } : head,
      );
      return;
    }
    current.epochs.set(chat, epoch + 1);
    await writing(current, chat, epoch + 1, async () => {
      check();
      await forgetChat(current, chat, true);
    });
    check();
    await outbox.resume(chat);
    current.delivery?.kick(chat, true);
    const head = headView(emptyHead(chat));
    const reset = {
      chat,
      head,
      seqs: [],
      targets: [],
      pending: [],
      reset: true,
    };
    broadcast('chat/changed', reset);
    await loadPage(current, chat, { limit: PAGE });
    tell(current, chat);
  };

  const recover = async (name, progress = {}, save = async () => {}) => {
    const current = session();
    const server = client();
    const check = () => {
      checkRelay(client, server);
      if (current.closed || name !== node) fail('sync/offline');
    };
    const scope = headScope(current);
    const query = { entity: HEAD, scope, limit: 1 };
    let { cursor } = progress;
    do {
      check();
      const page = await queryPage(storage, { ...query, cursor }, {});
      const row = productRecord(page.items[0]);
      if (row !== null) {
        try {
          await recoverChat(current, row.data, progress, save, check);
        } catch (error) {
          if (!UNRECOVERED.includes(codeOf(error))) throw error;
        }
      }
      cursor = page.cursor;
      progress = { personal: true, cursor };
      if (cursor !== null) await save(progress);
    } while (cursor !== null);
    check();
    await reconnected();
  };

  // Chats followed or no longer followed; without `chats` all of them
  const followedChanged = async (chats) => {
    const current = active;
    if (current === null || current.closed || !isOnline()) return;
    await follows.followed(current, chats);
  };

  // The copy stays until `forget`; the role goes at once
  const onRemoved = (current) => (data) => {
    if (current.closed || !isRostered(data?.chat)) return;
    const { chat } = data;
    const task = async () => {
      const removed = (head) => ({ ...head, role: null, removed: true });
      await changeHead(current, chat, removed);
      changed(chat);
      tell(current, chat);
    };
    quietly(task());
  };

  const configure = (current) => (api) => {
    const listeners = {
      head: onHead(current),
      mark: onMark(current),
      removed: onRemoved(current),
    };
    for (const name in listeners) api.on(name, listeners[name]);
    current.listeners.push(() => {
      for (const name in listeners) api.off(name, listeners[name]);
    });
    return api;
  };

  const close = async () => {
    const current = active;
    active = null;
    if (current === null) return;
    current.closed = true;
    current.delivery?.close();
    current.history.close();
    clearInterval(current.sweeper);
    for (const timer of current.repairs.values()) clearTimeout(timer);
    current.repairs.clear();
    for (const { timer } of current.retries.values()) clearTimeout(timer);
    current.retries.clear();
    clearTimeout(current.resubscribe?.timer);
    current.follows.clear();
    for (const remove of current.listeners) remove();
    current.listeners.length = 0;
    current.outbox.close();
    current.inflight.clear();
    current.heads.clear();
    current.watched.clear();
    current.unopened.clear();
    current.askedKeys.clear();
    current.states.clear();
    current.writes.clear();
    current.groups.clear();
    current.abouts.clear();
    current.repaired.clear();
    current.asked.clear();
    current.profiles.clear();
  };

  const membershipChanged = async () => {
    const current = active;
    if (current === null) return;
    current.outbox.kick();
    await reconnected();
  };

  const blocksChanged = async () => {
    const current = active;
    if (current === null) return;
    current.outbox.reconnected();
    current.delivery?.resume();
    if (!current.delivery) return;
    for await (const { chat, problem } of eachHead(current)) {
      if (!problem) current.delivery.kick(chat, true);
    }
  };

  const peerOffers = async () => {
    const current = session();
    const allowed = [];
    for (const item of current.outbox.offers()) {
      if (await blockOf(item.chat)) continue;
      if (!current.closed) allowed.push(item);
    }
    return allowed;
  };

  // What the copy holds is left out: the node's entry is there. It is
  // looked for again after keeping, as it may come meanwhile
  const peerKeep = async (deviceId, items, mode) => {
    const current = session();
    if (current.storageOnly) return [];
    const kept = [];
    const stored = [];
    for (const item of items) {
      const found = await copyOf(item.chat).find(item.opId);
      if (found === null) kept.push(item);
      else if (found.content?.op === item.text) stored.push(item.opId);
    }
    if (current.closed) return [];
    const given = await current.outbox.keep(deviceId, kept, mode);
    const received = new Set(given);
    for (const item of kept) {
      const found = await copyOf(item.chat).find(item.opId);
      if (found === null) continue;
      if (found.content?.op === item.text) {
        await current.outbox.confirm(item.chat, [item.opId], [found.seq]);
      } else {
        received.delete(item.opId);
        await current.outbox.conflict(item.chat, [item.opId]);
      }
    }
    return stored.concat([...received]);
  };

  // A receipt counts only for an own entry under its id
  const authorOf = (entry) => {
    try {
      return parsedOf(entry)?.header.userId ?? '';
    } catch {
      return '';
    }
  };

  const delivered = async (chat, ops) => {
    const current = session();
    const scope = receipts(current, chat);
    const epoch = epochOf(current, chat);
    await writing(current, chat, epoch, async () => {
      const seqs = [];
      const own = (item) => !item.received && item.state !== 'failed';
      const waiting = current.outbox.list(chat).filter(own);
      const pending = new Set(waiting.map((item) => item.opId));
      const { peer } = await readHead(current, chat);
      let added = false;
      for (const opId of ops) {
        const found = await copyOf(chat).find(opId);
        if (found && found.seq <= peer) continue;
        const isOwn = found
          ? authorOf(found) === current.userId
          : pending.has(opId);
        if (!isOwn) continue;
        if (await products.read(opId, { entity: OUTBOX, scope })) continue;
        const held = await blockOf(chat);
        if (held !== '' || current.closed) return;
        await products.set(OUTBOX, scope, opId, { delivered: true });
        if (found) seqs.push(found.seq);
        added = true;
      }
      if (added) tell(current, chat, seqs);
    });
  };

  const local = () => {
    const current = active;
    if (current === null || current.closed || current.storageOnly) return null;
    return { userId: current.userId, deviceId: current.deviceId };
  };

  const priorOf = async (current, chat, { add, remove, founding }) => {
    if (founding !== undefined) return 0;
    const alone = add.length === 0 && remove.length === 1;
    const leaving = alone && remove[0] === current.userId;
    if (leaving && requests.isHeld(current, chat)) {
      return (await readHead(current, chat)).roster;
    }
    return rosterOf(current, chat);
  };

  // After `entry/key` or `entry/prior`: the newest entries and roster
  const refreshChat = async (current, chat) => {
    if (requests.isHeld(current, chat)) {
      current.asked.delete(`role ${chat}`);
      await learnRole(current, chat);
      return;
    }
    await refreshNewest(current, chat, PAGE);
    if (isListed(chat)) await quietly(catchUpRoster(current, chat));
  };

  const place = async (current, chat, parsed, guest) => {
    if (!options.place) return;
    const body = await openBody(current, chat, parsed, new Set());
    if (!body) return;
    if (await blockOf(chat)) return;
    if (current.closed) return;
    const { opId } = parsed.header;
    const item = { chat, opId, op: parsed.text, files: filesOf(body) };
    await options.place(item, guest);
  };

  const deliveryOf = (current) => {
    if (current.storageOnly || !options.nodes) return null;
    return createChatDelivery({
      storage,
      userId: current.userId,
      nodes: options.nodes,
      remote,
      replica: () => node,
      copyOf,
      heldOf: blockOf,
      pending: (chat, id) => current.outbox.pending(chat, id),
      pendingKey: (chat, key) => current.outbox.pendingKey(chat, key),
      keyOf: async (chat, commit) => {
        const [seq] = await current.chain.seqsOf(chat, [commit]);
        return seq ? storedAt(chat, seq) : null;
      },
      verify: async (chat, entry) => {
        const parsed = parsedOf(entry);
        if (parsed.header.userId !== current.userId) return null;
        return checkEntry(current, chat, entry);
      },
      place: (chat, parsed) => place(current, chat, parsed, true),
      changed: (chat, id) => {
        const notify = (entry) => {
          if (!current.closed) tell(current, chat, entry ? [entry.seq] : []);
        };
        copyOf(chat).find(id).then(notify).catch(report);
      },
      dropScope,
      report,
    });
  };

  const start = async () => {
    const owner = await account();
    if (owner === null) return;
    const { userId, deviceId } = owner;
    const device = deviceOf((await signer()).state, deviceId);
    const storageOnly = device?.kind === 'storage';
    node = await nodeName();
    const current = {
      userId,
      deviceId,
      closed: false,
      connected: null,
      storageOnly,
      busy: 0,
      outbox: null,
      unit: null,
      heads: new Map(),
      inflight: new Map(),
      watched: new Map(),
      unopened: new Map(),
      groups: new Map(),
      abouts: new Map(),
      order: createChatOrder(storage, node),
      profiles: new Map(),
      profiling: new Set(),
      requests: new Map(),
      shown: new Set(),
      repaired: new Map(),
      repairs: new Map(),
      follows: new Map(),
      retries: new Map(),
      resubscribe: null,
      askedKeys: new Set(),
      states: new Map(),
      writes: new Map(),
      epochs: new Map(),
      asked: new Set(),
      sweeper: null,
      listeners: [],
      chain: null,
      reread: new Set(),
    };
    current.history = historyOf(current);
    current.chain = keyChainOf(current);
    current.delivery = deliveryOf(current);
    current.unit = createRelayUnit('chats', 'sync/offline', configure(current));
    current.outbox = createChatOutbox({
      storage,
      userId,
      signer,
      seenOf: async (chat) => (await readHead(current, chat)).seq,
      keysOf: (chat) => listKeysOf(current, chat),
      direct: options.direct,
      remote,
      offer: current.delivery?.offer,
      waitingKey: current.delivery?.waitingKey,
      resume: current.delivery?.kick,
      dropScope,
      place: (item) => place(current, item.chat, readEntry(item.text), false),
      recordOf,
      files,
      node: {
        online: isOnline,
        append: (chat, ops) => call(current, 'append', { chat, ops }),
      },
      changed: (chat, seqs) => {
        tell(current, chat, seqs);
        changed();
      },
      stored: (chat, seqs) => loadStored(current, chat, seqs),
      refreshChat: (chat) => refreshChat(current, chat),
      priorOf: (chat, change) => priorOf(current, chat, change),
      heldOf: blockOf,
      report,
    });
    if (!storageOnly) await current.outbox.open();
    active = current;
    for await (const head of eachHead(current)) {
      await current.history.add(head.chat, head.seq, head.problem);
      if (head.peer && isDirectScope(head.chat)) {
        pruneReceipts(current, head.chat);
      }
      if (!head.problem) current.delivery?.kick(head.chat);
    }
    if (storageOnly) return;
    current.outbox.kick();
    const sweep = async () => {
      await quietly(current.outbox.expire());
      await quietly(sweepDue(current));
    };
    current.sweeper = setInterval(sweep, SWEEP_MS);
    sweep();
  };

  // A sign-in that ends while the lists start again finds no session
  const restart = async () => {
    await close();
    await start();
    await quietly(reconnected());
  };

  // A request shows no entries until it is accepted
  const pageOf = async (args) => {
    const current = session();
    const chat = args?.chat;
    if (!current.storageOnly && !requests.isHeld(current, chat)) {
      return page(args);
    }
    const head = await readHead(current, chat);
    const more = { before: false, after: false };
    const view = headView(head);
    return { chat, items: [], related: [], head: view, missing: [], more };
  };

  const foreground =
    (task, full = false) =>
    async (args) => {
      const current = session();
      if (full && current.storageOnly) fail('auth/denied');
      current.busy++;
      try {
        return await task(args);
      } finally {
        current.busy--;
      }
    };

  // The member record this device verified, for the links of a group
  const memberOf = async (args) => {
    session();
    const { chat, userId } = args ?? {};
    if (!isRostered(chat) || !isUserId(userId)) fail('chat/invalid');
    return roster.peerMember(chat, userId);
  };

  const api = {
    history: async ({ retry } = {}) => {
      const { history } = session();
      return retry ? history.retry() : history.status();
    },
    page: foreground(pageOf),
    send: foreground(send, true),
    found: foreground(found, true),
    profiles: foreground(profiles.list),
    cancel: foreground(cancel, true),
    retry: foreground(retry, true),
    search: foreground(search, true),
    summary: foreground(summary),
    mark: foreground(mark, true),
    pins: foreground(pins, true),
    files: foreground(listFiles, true),
    members: listMembers,
    member: memberOf,
    forget,
    catalogue: follows.catalogue,
    list: follows.list,
  };

  const peerSeqOf = async (chat, opId) => {
    if (!isChat(chat) || !isRandomId(opId)) return null;
    const found = await copyOf(chat).find(opId);
    return found?.seq ?? null;
  };

  const BLOB_BYTES = 32;

  const isFileAsk = (chat, opId, blob) =>
    isChat(chat) && isRandomId(opId) && isHex(blob, BLOB_BYTES);

  const openedAt = async (current, chat, found) => {
    const parsed = await verify.checkEntry(current, chat, found);
    if (parsed === null) return null;
    const missing = new Set();
    return verify.openBody(current, chat, parsed, missing, found.seq);
  };

  const fileKeyOf = async (chat, opId, blob) => {
    const current = active;
    const isOpen = current !== null && !current.closed;
    if (!isOpen || current.storageOnly || !isFileAsk(chat, opId, blob)) {
      return null;
    }
    const found = await copyOf(chat).find(opId);
    if (found?.erased) return null;
    const body =
      found === null
        ? await verify.receivedBody(current, chat, opId)
        : await openedAt(current, chat, found).catch(() => null);
    if (body === null || current.closed) return null;
    const file = filesOf(body).find((item) => item.blob === blob);
    if (file === undefined) return null;
    return file.key === '' ? new Uint8Array(0) : unb64u(file.key);
  };

  const peer = {
    offers: peerOffers,
    keep: peerKeep,
    withdrawn: (deviceId, opId) => session().outbox.withdrawn(deviceId, opId),
    delivered,
    member: roster.peerMember,
    verify: (parsed) => verify.verifyOffered(session(), parsed),
    seqOf: peerSeqOf,
  };

  return {
    api,
    peer,
    start,
    close,
    restart,
    recover,
    reconnected,
    membershipChanged,
    requestsChanged,
    copiesChanged,
    blocksChanged,
    followedChanged,
    accountMoved,
    fileKeyOf,
    local,
  };
};

export { createChatLists };
