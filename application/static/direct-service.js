import { b64u, fail, isB64u, unb64u } from './canonical.js';
import { sha256 } from './suite.js';
import {
  createAccept,
  createPolicy,
  createRequest,
} from './conversation-record.js';
import {
  digestOf,
  peerOfRecord,
  readRecord,
  verifyRecord,
} from './conversation-record.js';
import {
  createToken,
  invitationLink,
  readInvitation,
} from './contact-invitation.js';
import { createContactNodes } from './contact-nodes.js';
import { isHome, isReachable, sameHome } from './node-home.js';
import { isFullAt, replay } from './account-list.js';
import { conversationIdOf, isUserId } from './ids.js';
import { createScopeState, createWriter } from './protected-storage.js';
import { queueLock } from './queue-lock.js';
import { directScope } from './scopes.js';

const MAX_INCOMING = 64;
const DIRECT = 'direct:';
const QUIET = new Set(['sync/offline', 'auth/required', 'direct/changed']);
const codeOf = (error) => error?.code ?? error?.message ?? 'direct/error';
const tokenHash = async (token) => b64u(await sha256(unb64u(token)));

const metaOf = (record, sent = true) => ({
  text: record.text,
  by: (record.body ?? record).deviceId,
  digest: record.digest,
  sent,
});

const askedOf = (request) => ({
  ...readRecord(request.text, 'request'),
  digest: request.digest,
});

const entryOf = (asked, userId) => {
  const request = asked.body ?? asked;
  const mine = request.userId === userId;
  const home = mine ? request.home : request.peerHome;
  const peerHome = mine ? request.peerHome : request.home;
  return {
    conversation: request.conversation,
    peer: peerOfRecord(request, userId),
    state: mine ? 'requested' : 'incoming',
    home,
    peerHome,
    request: metaOf(asked, !asked.body),
    local: null,
    accept: null,
    renewal: null,
    blocked: false,
    limited: false,
    cut: false,
    revision: 0,
    policy: null,
    changes: [],
  };
};

const foreign = (entry) => !sameHome(entry.home, entry.peerHome);
const removed = (entry) => entry.state === 'removed';
const currentPair = (entry) =>
  entry.previous && !entry.blocked ? entry.previous : entry;
// Only a policy no own device vouches for blocks with another kind
const isLost = (entry) =>
  entry.blocked &&
  entry.policy !== null &&
  !entry.changes.length &&
  readRecord(entry.policy, 'policy').kind !== 'block';
const delivered = (reply) => ['stored', 'duplicate'].includes(reply?.status);

const createDirectService = (options) => {
  const { identity, storage, broadcast = () => {} } = options;
  const { accounts = null, home, readList, session = () => '' } = options;
  const { isBlocked = () => false, onBlocked = async () => {} } = options;
  const { isBlockKnown = () => true, blocksReady = () => true } = options;
  const { readBlock = async () => {} } = options;
  const { readPair = async () => null, writePair = async () => {} } = options;
  const { report = () => {}, transport = null } = options;
  const { createNodes = createContactNodes, connect } = options;
  let status = { state: 'off', code: '' };
  let active = null;
  let started = null;
  let generation = 0;
  const serial = queueLock();
  const edits = queueLock();
  const mismatches = new WeakSet();

  const isCut = (entry) =>
    removed(entry) || entry.blocked || isBlocked(entry.peer, active?.userId);

  const viewOf = (entry) => {
    if (entry.previous && (entry.state === 'requested' || entry.drop)) {
      const view = viewOf(entry.previous);
      if (!entry.drop) view.pending = true;
      return view;
    }
    return {
      conversation: entry.conversation,
      chat: directScope(entry.conversation),
      peer: entry.peer,
      state: entry.state,
      sent: entry.request.sent && (entry.accept?.sent ?? true) && !entry.intro,
      blocked: isCut(entry),
      foreign: foreign(entry),
      keyChanged: mismatches.has(entry),
    };
  };

  const view = () => {
    if (active === null) return { ...status };
    const entries = [...active.table.values()];
    const conversations = entries
      .filter((e) => !e.drop || e.previous)
      .map(viewOf);
    const { userId, deviceId, last } = active;
    return { ...status, userId, deviceId, conversations, last };
  };

  const publish = (next = status) => {
    status = next;
    broadcast('direct/state', view());
  };

  const ready = (args) => {
    if (status.state !== 'ready' || active === null) {
      fail(status.code || `direct/${status.state}`);
    }
    const { expected } = args ?? {};
    if (
      expected !== undefined &&
      (expected?.userId !== active.userId ||
        expected.deviceId !== active.deviceId)
    ) {
      fail('direct/changed');
    }
    return active;
  };

  const ownState = () => identity.useAccount((store) => store.state());

  const check = async (current, link) => {
    const owner = await identity.api.identity();
    if (
      current !== active ||
      options.signal?.aborted ||
      identity.snapshot().state !== 'ready' ||
      owner?.userId !== current.userId ||
      owner.deviceId !== current.deviceId
    ) {
      fail('direct/changed');
    }
    if (link !== undefined && (!transport?.available() || session() !== link)) {
      fail('sync/offline');
    }
  };

  const homeOf = async (current) => {
    const value = await home(current.userId, current.deviceId);
    await check(current);
    if (!isHome(value)) fail('sync/offline');
    if (current.home && !sameHome(current.home, value)) current.nodes.close();
    current.home = value;
    return value;
  };

  const signer = async (current) => {
    const home = await homeOf(current);
    const state = await ownState();
    await check(current);
    const { userId, deviceId } = current;
    if (state.userId !== userId || !isFullAt(state, deviceId, Infinity)) {
      fail('direct/no-access');
    }
    const signPrivate = await identity.use((keys) => keys.signPrivate);
    return {
      userId,
      deviceId,
      signPrivate,
      home,
      seq: state.seq,
      head: state.head,
    };
  };

  const peerState = async (userId) => {
    if (accounts === null) return null;
    const states = await accounts.check([userId]);
    return states.get(userId) ?? null;
  };

  const lookupOf = (current) => async (userId, seq) => {
    if (current.userId === userId) {
      if (!seq) return ownState();
      return identity.useAccount((store) =>
        replay(store.texts().slice(0, seq)),
      );
    }
    const state = await peerState(userId);
    if (!seq || !state) return state;
    const list = await readList(userId);
    if (list.state.head !== state.head) fail('conversation/head');
    return replay(list.texts.slice(0, seq));
  };

  const route = (current, conversation, intro = false) => {
    if (active !== current || options.signal?.aborted) return null;
    const found = current.table.get(conversation);
    if (!found) return null;
    const entry = intro ? found : currentPair(found);
    if (
      !current.served ||
      !current.home ||
      !sameHome(entry.home, current.home) ||
      !foreign(entry) ||
      isCut(entry) ||
      entry.drop ||
      !entry.request.sent ||
      entry.intro?.expires <= Date.now() ||
      !blocksReady() ||
      !isBlockKnown(entry.peer, current.userId)
    ) {
      return null;
    }
    const { userId, deviceId } = current;
    return {
      userId,
      deviceId,
      conversation,
      peer: entry.peer,
      home: entry.peerHome,
      here: current.home.endpoint,
      request: entry.request.digest,
      pending: entry.state !== 'open' || !entry.accept?.sent || !!entry.intro,
    };
  };

  const save = async (current) => {
    await check(current);
    const items = [...current.table.values()];
    const positions = [...current.positions];
    const { invitations } = current;
    await current.state.write('conversations', {
      served: current.served,
      items,
      positions,
      invitations,
    });
  };

  const retry = (current, delay = 5000) => {
    if (current !== active || current.retry) return;
    current.retry = setTimeout(() => {
      current.retry = null;
      if (current === active) syncConversations().catch(report);
    }, delay);
    current.retry.unref?.();
  };

  const issue = (current, error) => {
    if (current !== active) return;
    const code = codeOf(error);
    current.last = code;
    if (!QUIET.has(code)) report(error);
    if (code !== 'direct/changed' && transport?.available()) retry(current);
  };

  const expire = (current) => {
    clearTimeout(current.timer);
    const now = Date.now();
    let next = Infinity;
    current.invitations = current.invitations.filter(({ expires }) => {
      if (expires <= now) return false;
      next = Math.min(next, expires);
      return true;
    });
    for (const entry of current.table.values()) {
      if (!entry.intro?.token) continue;
      if (entry.intro.expires > now) {
        next = Math.min(next, entry.intro.expires);
        continue;
      }
      delete entry.intro;
      entry.drop = true;
    }
    if (!Number.isFinite(next)) return;
    current.timer = setTimeout(() => {
      if (active !== current) return;
      expire(current);
      current
        .save()
        .then(() => publish())
        .catch(report);
      syncConversations().catch(report);
    }, next - now);
    current.timer.unref?.();
  };

  const requestOf = async (current, peer, peerHome, previous, token) => {
    const author = await signer(current);
    const options = { ...author, peer, peerHome };
    if (token) options.hash = await tokenHash(token);
    const made = await createRequest(options);
    const entry = entryOf(made, current.userId);
    if (previous) entry.previous = previous;
    if (foreign(entry)) {
      const local = await createAccept({
        ...author,
        request: made,
        local: true,
      });
      entry.local = local.text;
    }
    return entry;
  };

  const vouchedFor = async (current, { conversation, request, accept }) => {
    if (!accept) return null;
    const pair = await readPair(current.userId, conversation);
    if (!pair) return null;
    const asked = await digestOf(request);
    const answered = await digestOf(accept);
    const isPair = pair.request === asked && pair.accept === answered;
    return isPair ? pair : null;
  };

  // A signer removed since is good for a text this device holds already,
  // for the contact's request an own accept names, as no device accepts a
  // request of a removed signer, and for a pair own devices vouch for.
  // Else the item is `conversation/removed`; a policy no own device
  // vouches for keeps the contact blocked until a present device signs
  const verifyItem = async (current, item, here) => {
    const { conversation, request: text, local, accept, policy } = item;
    const body = readRecord(text, 'request');
    if (body.conversation !== conversation) fail('conversation/relation');
    const peer = peerOfRecord(body, current.userId);
    const mine = body.userId === current.userId;
    const theirs = mine ? body.peerHome : body.home;
    if (!sameHome(here, mine ? body.home : body.peerHome)) {
      fail('conversation/home');
    }
    if (!isReachable(theirs.endpoint, here.endpoint)) fail('conversation/home');
    const lookup = lookupOf(current);
    const known = current.table.get(conversation);
    const held = [known?.request.text, known?.local, known?.accept?.text];
    if (!mine || accept) accounts?.hint?.(peer, '');
    let vouched = null;
    const checked = async (options, allowRemoved) => {
      try {
        return await verifyRecord({ ...options, lookup, allowRemoved });
      } catch (error) {
        if (allowRemoved || codeOf(error) !== 'conversation/denied') {
          throw error;
        }
        const seen = await verifyRecord({
          ...options,
          lookup,
          allowRemoved: true,
        });
        vouched ??= vouchedFor(current, item);
        const pair = await vouched;
        if (options.kind === 'policy') {
          return { ...seen, isLost: pair?.policy !== seen.digest };
        }
        return pair ? seen : fail('conversation/removed');
      }
    };
    const named = !mine && Boolean(accept);
    const isHeld = mine && held.includes(text);
    const request = { text, kind: 'request' };
    const asked = await checked(request, named || isHeld);
    const entry = entryOf(asked, current.userId);
    entry.created = item.created ?? 0;
    const other = foreign(entry);
    if (Boolean(local) !== (mine && other)) fail('conversation/relation');
    const verify = (text, kind, isLocal = false) => {
      const options = { text, kind, request: asked, local: isLocal };
      const isHeld = kind !== 'policy' && held.includes(text);
      return checked(options, isHeld);
    };
    if (local) {
      await verify(local, 'accept', true);
      entry.local = local;
    }
    if (accept) {
      entry.accept = metaOf(await verify(accept, 'accept'));
      entry.state = 'open';
    }
    if (policy) {
      const seen = await verify(policy, 'policy');
      if (seen.userId !== current.userId) fail('conversation/denied');
      entry.revision = seen.prior + 1;
      entry.policy = policy;
      entry.blocked = seen.kind === 'block' || seen.isLost === true;
      if (seen.kind === 'remove' && !seen.isLost) entry.state = 'removed';
    }
    return entry;
  };

  const send = async (current, link, record, kind, options) => {
    if (!record || record.sent) return;
    const args = { text: record.text, ...options };
    await check(current, link);
    const reply = await transport[kind](args);
    await check(current, link);
    if (!delivered(reply)) fail('conversation/invalid');
    record.sent = true;
  };

  const renew = async (current, entry, link) => {
    const pending = entry.renewal;
    if (!pending || isCut(entry) || !blocksReady()) return false;
    try {
      if (pending.mine) {
        await send(current, link, pending.request, 'request');
        return false;
      }
      if (!pending.accept) {
        const request = askedOf(pending.request);
        const author = await signer(current);
        const made = await createAccept({ ...author, request });
        pending.accept = metaOf(made, false);
        await current.save();
      }
      if (isCut(entry)) return false;
      await send(current, link, pending.accept, 'accept');
      entry.revision = 0;
      entry.policy = null;
      entry.changes = [];
      entry.request = pending.request;
      entry.accept = pending.accept;
      entry.renewal = null;
      return true;
    } catch (error) {
      if (codeOf(error) !== 'conversation/exists') throw error;
      entry.renewal = null;
      return true;
    }
  };

  // With `allowRemoved` the pair is vouched for already and only the
  // policy needs a signer in force
  const isInForce = async (current, entry, options = {}) => {
    const { policy = null, allowRemoved = false } = options;
    const lookup = lookupOf(current);
    try {
      const text = entry.request.text;
      const asked = { text, kind: 'request', lookup, allowRemoved };
      const request = await verifyRecord(asked);
      const accept = { text: entry.accept.text, kind: 'accept', request };
      await verifyRecord({ ...accept, lookup, allowRemoved });
      if (policy === null) return true;
      await verifyRecord({ text: policy, kind: 'policy', request, lookup });
      return true;
    } catch (error) {
      if (codeOf(error) !== 'conversation/denied') throw error;
      return false;
    }
  };

  const carry = async (current, entry, link) => {
    const request = entry.request.text;
    const accept = entry.accept.text;
    await check(current, link);
    try {
      await transport.admit({ request, accept });
      return false;
    } catch (error) {
      if (codeOf(error) !== 'conversation/invalid') throw error;
    }
    if (await isInForce(current, entry)) return false;
    const made = await requestOf(current, entry.peer, entry.home);
    entry.renewal = { request: made.request, accept: null, mine: true };
    await current.save();
    return renew(current, entry, link);
  };

  const vouchOf = (entry) => {
    if (removed(entry) || !entry.accept?.sent) return '';
    return `${entry.accept.digest}:${entry.revision}`;
  };

  const isDue = (entry) =>
    !entry.drop && (entry.vouched ?? '') !== vouchOf(entry);

  // Own devices vouch for a pair and its policy a device verified while
  // their signers were in force; the record goes once the contact is
  // removed
  const vouch = async (current, entry) => {
    const due = vouchOf(entry);
    const { conversation, policy } = entry;
    const accept = entry.accept?.digest ?? '';
    const found = await readPair(current.userId, conversation);
    const put = async (pair) => {
      await check(current);
      await writePair(current.userId, conversation, pair);
    };
    if (due === '') {
      const isStale = found !== null && found.accept === accept;
      if (isStale) await put(null);
    } else {
      const request = entry.request.digest;
      const named = policy ? await digestOf(policy) : '';
      const isPair = found?.request === request && found.accept === accept;
      if (!isPair || found.policy !== named) {
        const options = { policy, allowRemoved: isPair };
        const isSure = await isInForce(current, entry, options);
        if (isSure) await put({ request, accept, policy: named });
      }
    }
    entry.vouched = due;
  };

  const vouchAll = async (current, seen) => {
    if (!blocksReady()) return;
    const refresh = current.refreshPairs;
    current.refreshPairs = false;
    for (const entry of current.table.values()) {
      if (seen.get(entry.conversation) !== entry.request.text) continue;
      if (!isDue(entry) && !(refresh && entry.accept?.sent)) continue;
      await vouch(current, entry).catch((error) => issue(current, error));
    }
  };

  const cut = async (current, entry) => {
    const now = isCut(entry);
    if (entry.cut === now) return;
    entry.cut = now;
    if (now) {
      entry.limited = true;
      current.nodes.close(entry.conversation);
    }
    await onBlocked(directScope(entry.conversation), entry.peer);
  };

  const signedChange = async (current, entry, kind, prior) => {
    const request = askedOf(entry.request);
    const author = await signer(current);
    const { text } = await createPolicy({ ...author, request, kind, prior });
    await check(current);
    return { text, prior };
  };

  const learnPolicy = async (current, known, entry) => {
    const { policy, revision } = entry;
    const pending = known.changes;
    const sent = pending.findIndex((item) => item.text === policy);
    if (sent >= 0) {
      pending.splice(0, sent + 1);
    } else if (pending.length) {
      const { kind } = readRecord(pending.at(-1).text, 'policy');
      const keep = (kind === 'remove' || kind === 'block') && !entry.blocked;
      const next =
        keep && !removed(entry)
          ? await signedChange(current, known, kind, revision)
          : null;
      pending.length = 0;
      if (next) pending.push(next);
      else if (entry.blocked) known.state = entry.state;
    }
    known.policy = policy;
    known.revision = revision;
    if (!pending.length) known.blocked = entry.blocked;
    if (removed(entry)) {
      known.state = 'removed';
      delete known.intro;
    }
    await cut(current, known);
  };

  const entryFor = (current, args) => {
    const { conversation, peer } = args ?? {};
    const id = conversation ?? conversationIdOf(current.userId, peer);
    const entry = current.table.get(id);
    if (!entry || entry.drop) fail('direct/unknown');
    return entry;
  };

  const liveRequest = async (current, entry) => {
    if (transport?.available()) accounts?.hint?.(entry.peer, '');
    const lookup = lookupOf(current);
    return verifyRecord({ text: entry.request.text, kind: 'request', lookup });
  };

  const push = async (current, entry, link) => {
    if (entry.drop) return;
    if (!entry.request.sent && !isCut(entry)) {
      const token = entry.intro?.token;
      const args = {};
      if (entry.local) {
        args.local = entry.local;
        if (token) args.hash = await tokenHash(token);
      } else if (token) {
        args.token = token;
      }
      await send(current, link, entry.request, 'request', args);
      if (args.token) delete entry.intro;
    }
    if (!entry.request.sent || entry.drop) return;
    if (entry.accept && !entry.accept.sent && !isCut(entry)) {
      await liveRequest(current, entry);
      if (!isCut(entry) && !entry.drop) {
        await send(current, link, entry.accept, 'accept');
        delete entry.previous;
        if (!removed(entry)) entry.state = 'open';
      }
    }
    while (entry.changes.length) {
      const { text, prior } = entry.changes[0];
      await check(current, link);
      const done = await transport.policy({ text });
      await check(current, link);
      if (done.revision !== prior + 1) fail('entry/prior');
      entry.revision = done.revision;
      entry.policy = text;
      entry.changes.shift();
    }
  };

  const answer = async (current, entry) => {
    await readBlock(entry.peer, current.userId);
    if (entry.state !== 'incoming' || entry.accept || isCut(entry)) {
      fail('direct/state');
    }
    const request = await liveRequest(current, entry);
    const author = await signer(current);
    const made = await createAccept({ ...author, request });
    await check(current);
    if (entryFor(current, entry) !== entry || isCut(entry)) {
      fail('direct/changed');
    }
    entry.accept = metaOf(made, false);
    if (foreign(entry)) entry.intro = { text: made.text };
    return entry;
  };

  const learn = async (current, item, here, link) => {
    const { conversation } = item;
    const known = current.table.get(conversation);
    const same = known?.request.text === item.request;
    if (known?.drop === 'refused' && !same) delete known.drop;
    if (known?.drop) return false;
    const reverted = known?.previous?.request.text === item.request;
    if (
      !same &&
      !reverted &&
      known?.created &&
      !(item.created > known.created)
    ) {
      return false;
    }
    if (
      same &&
      known.request.sent &&
      known.accept?.sent &&
      known.accept.text === item.accept &&
      known.policy === (item.policy ?? null) &&
      !isLost(known) &&
      known.local === (item.local ?? null) &&
      sameHome(known.home, here)
    ) {
      return false;
    }
    const entry = await verifyItem(current, item, here);
    if (!same && item.previous) {
      if (item.previous.conversation !== conversation || item.accept) {
        fail('conversation/relation');
      }
      try {
        entry.previous = await verifyItem(current, item.previous, here);
      } catch (error) {
        if (codeOf(error) !== 'conversation/removed') throw error;
      }
    }
    await check(current, link);
    if (current.table.get(conversation) !== known || known?.drop) return false;
    if (same) {
      known.request.sent = true;
      known.created = entry.created;
      if (!foreign(known)) delete known.intro;
      if (!entry.accept && known.accept?.sent) return false;
      if (entry.revision < known.revision) return false;
      if (entry.accept) {
        delete known.previous;
        if (!entry.local && foreign(entry) && !known.accept?.sent) {
          known.intro = { text: entry.accept.text };
        }
        if (entry.accept.text === known.accept?.text) known.accept.sent = true;
        else if (known.accept?.sent) fail('conversation/relation');
        else known.accept = entry.accept;
        if (entry.request.by === current.deviceId && entry.local) {
          delete known.intro;
        }
        if (known.state !== 'removed') known.state = entry.state;
      }
      if (entry.revision > known.revision || isLost(known)) {
        await edits(() => learnPolicy(current, known, entry));
      }
      return true;
    }
    if (known?.accept && !removed(known) && !item.previous && !entry.accept) {
      if (!foreign(known) && !foreign(entry)) {
        known.renewal = {
          request: entry.request,
          accept: null,
          mine: entry.state === 'requested',
        };
        await current.save();
        return renew(current, known, link);
      }
      if (isCut(known) || !sameHome(known.peerHome, entry.peerHome)) {
        return false;
      }
      entry.previous = known;
    }
    if (entry.state === 'incoming') {
      const incoming = [...current.table.values()].filter(
        (e) => e.state === 'incoming',
      );
      if (incoming.length >= MAX_INCOMING) return false;
    }
    if (entry.accept && foreign(entry) && !entry.local && !removed(entry)) {
      entry.intro = { text: entry.accept.text };
    }
    const crossed =
      entry.state === 'incoming' &&
      known?.state === 'requested' &&
      sameHome(known.home, entry.home) &&
      sameHome(known.peerHome, entry.peerHome) &&
      !known.changes.length &&
      !known.revision &&
      !entry.revision &&
      !isCut(known);
    if (
      crossed &&
      (!blocksReady() || !isBlockKnown(entry.peer, current.userId))
    ) {
      current.waitForBlocks = true;
      return false;
    }
    if (known) current.nodes.close(conversation);
    current.table.set(conversation, entry);
    if (crossed) {
      await edits(async () => {
        await liveRequest(current, known);
        await answer(current, entry);
      });
      await current.save();
      await push(current, entry, link);
    }
    await cut(current, entry);
    return true;
  };

  const pull = async (current, here, link) => {
    const seen = new Map();
    const invalid = new Set();
    let changed = 0;
    let after = 0;
    for (;;) {
      await check(current, link);
      const page = await transport.conversations({ after });
      await check(current, link);
      if (page.items.length > 64) fail('conversation/size');
      for (const item of page.items) {
        if (seen.has(item.conversation)) fail('conversation/invalid');
        seen.set(item.conversation, item.request);
        try {
          if (await learn(current, item, here, link)) changed++;
        } catch (error) {
          invalid.add(item.conversation);
          const code = codeOf(error);
          const isRefused = code === 'conversation/denied' && !item.accept;
          if (isRefused || code === 'conversation/removed') {
            const entry = current.table.get(item.conversation);
            if (
              !item.accept &&
              entry?.state === 'incoming' &&
              entry.request.text === item.request
            ) {
              current.table.delete(item.conversation);
            }
            continue;
          }
          issue(current, error);
        }
      }
      after += page.items.length;
      if (after >= page.total) break;
      if (!page.items.length) fail('conversation/invalid');
    }
    return { changed, seen, invalid };
  };

  const dropPending = async (current, entry, link, text) => {
    const { conversation } = entry;
    if (text === entry.request.text) {
      await check(current, link);
      try {
        await transport.drop({ conversation, request: entry.request.digest });
      } catch (error) {
        if (codeOf(error) === 'conversation/exists') {
          delete entry.drop;
          return true;
        }
        if (codeOf(error) !== 'conversation/unknown') throw error;
      }
      await check(current, link);
    }
    if (entry.previous) current.table.set(conversation, entry.previous);
    else current.table.delete(conversation);
    return text && text !== entry.request.text;
  };

  const introduce = async (current, entry, link) => {
    const { conversation, intro } = entry;
    if (!route(current, conversation, true)) return;
    if (intro) {
      if (entry.accept && !entry.accept.sent) return;
      const { text, token } = intro;
      if (token && intro.expires <= Date.now()) return;
      const args = token ? { text, token } : { text };
      try {
        await current.nodes.introduce(conversation, args);
      } catch (error) {
        if (
          !entry.previous ||
          !token ||
          codeOf(error) !== 'guest/unavailable'
        ) {
          throw error;
        }
        await check(current, link);
        entry.drop = 'refused';
        delete entry.intro;
        retry(current);
        return;
      }
      await check(current, link);
      delete entry.intro;
      await current.save();
    } else if (entry.state === 'open' || entry.state === 'requested') {
      await current.nodes.evidence(conversation);
    }
  };

  const withdrawals = async (current, here, link) => {
    for (const item of [...current.invitations]) {
      if (!item.withdraw || !sameHome(item.home, here)) continue;
      await check(current, link);
      try {
        await transport.withdraw({ hash: item.hash });
      } catch (error) {
        if (codeOf(error) !== 'conversation/unknown') throw error;
      }
      await check(current, link);
      current.invitations = current.invitations.filter(
        (other) => other !== item,
      );
    }
  };

  function syncConversations() {
    const current = active;
    return serial(async () => {
      if (!current || active !== current || !transport?.available()) return 0;
      const link = session();
      const before = JSON.stringify(view());
      current.last = '';
      try {
        const here = await homeOf(current);
        if (!blocksReady()) current.waitForBlocks = true;
        expire(current);
        await withdrawals(current, here, link);
        for (const entry of [...current.table.values()]) {
          if (!sameHome(entry.home, here)) continue;
          try {
            await push(current, entry, link);
          } catch (error) {
            if (
              entry.previous &&
              !entry.request.sent &&
              ['conversation/exists', 'guest/unavailable'].includes(
                codeOf(error),
              )
            ) {
              current.table.set(entry.conversation, entry.previous);
              continue;
            }
            if (codeOf(error) !== 'conversation/exists') issue(current, error);
          }
        }
        const { changed, seen, invalid } = await pull(current, here, link);
        let again = false;
        const work = [];
        for (const entry of [...current.table.values()]) {
          if (!sameHome(entry.home, here) || invalid.has(entry.conversation)) {
            continue;
          }
          if (entry.drop) {
            const text = seen.get(entry.conversation);
            const reload = await dropPending(current, entry, link, text);
            again ||= reload;
            continue;
          }
          const found = seen.has(entry.conversation);
          if (!found && !entry.accept && entry.request.sent) {
            current.table.delete(entry.conversation);
            continue;
          }
          if (isCut(entry)) continue;
          if (foreign(entry)) {
            if (found) {
              work.push(
                introduce(current, entry, link).catch((error) =>
                  issue(current, error),
                ),
              );
            }
          } else if (!found && entry.state === 'open' && !entry.revision) {
            const renewed = entry.renewal
              ? await renew(current, entry, link)
              : await carry(current, entry, link);
            again ||= renewed;
          }
        }
        await Promise.all(work);
        if (again) await pull(current, here, link);
        await vouchAll(current, seen);
        return changed;
      } catch (error) {
        issue(current, error);
        return 0;
      } finally {
        if (active === current) {
          await current.save();
          if (JSON.stringify(view()) !== before) publish();
        }
      }
    });
  }

  const build = async (seen) => {
    await identity.start();
    if (seen !== generation) return;
    const { state, code } = identity.snapshot();
    if (state !== 'ready') {
      publish({ state: 'unavailable', code: code || 'identity/off' });
      return;
    }
    const { userId, deviceId } = await identity.api.identity();
    const allowed = isFullAt(await ownState(), deviceId, Infinity);
    if (seen !== generation) return;
    if (!allowed) {
      publish({ state: 'no-access', code: 'direct/no-access' });
      return;
    }
    const store = createScopeState(storage, userId, 'direct');
    const saved = await store.read('conversations');
    if (seen !== generation) return;
    const positions = new Map(saved?.positions);
    const current = {
      userId,
      deviceId,
      positions,
      state: store,
      served: saved?.served ?? true,
      table: new Map(),
      invitations: saved?.invitations ?? [],
      last: '',
    };
    current.nodes = createNodes({
      identity,
      connect,
      positions,
      report,
      route: (id, intro) => route(current, id, intro),
      onKey(id, matches) {
        const entry = current.table.get(id);
        if (!entry || active !== current) return;
        if (matches) {
          if (!mismatches.delete(entry)) return;
          if (current.last === 'node/key-mismatch') current.last = '';
        } else {
          if (mismatches.has(entry)) return;
          mismatches.add(entry);
          current.last = 'node/key-mismatch';
        }
        publish();
      },
    });
    current.save = createWriter(() => save(current));
    for (const item of saved?.items ?? []) {
      const asked = askedOf(item.request);
      const entry = entryOf(asked, userId);
      if (
        item.conversation !== entry.conversation ||
        entry.peer !== item.peer ||
        !sameHome(entry.home, item.home) ||
        !sameHome(entry.peerHome, item.peerHome)
      ) {
        fail('conversation/relation');
      }
      current.table.set(item.conversation, item);
    }
    if (saved && !transport?.available()) {
      const here = await home(userId, deviceId);
      if (seen !== generation) return;
      if (isHome(here)) current.home = here;
    }
    active = current;
    expire(current);
    if (saved) await current.save();
    if (current !== active) return;
    publish({ state: 'ready', code: '' });
    current.off = transport?.onConversation?.(() =>
      syncConversations().catch(report),
    );
    syncConversations().catch(report);
  };

  const start = () => {
    if (started) return started;
    const seen = generation;
    publish({ state: 'starting', code: '' });
    started = build(seen).catch((error) => {
      if (seen !== generation) return;
      report(error);
      active = null;
      publish({ state: 'failed', code: codeOf(error) });
    });
    return started;
  };

  const stop = async () => {
    generation++;
    const closing = active;
    active = null;
    started = null;
    if (!closing) return;
    clearTimeout(closing.retry);
    clearTimeout(closing.timer);
    closing.off?.();
    closing.nodes.close();
  };

  const restart = async () => {
    await stop();
    return start();
  };

  const edit = (task) => async (args) => {
    const current = ready(args);
    const result = await edits(async () => {
      await check(current);
      const result = await task(current, args);
      await current.save();
      await check(current);
      publish();
      return result;
    });
    await syncConversations();
    await check(current);
    return result.request ? viewOf(result) : result;
  };

  const invite = async (args) => {
    const current = ready(args);
    const link = session();
    const { userId } = current;
    const home = await homeOf(current);
    if (!home.endpoint.startsWith('https://')) fail('conversation/invalid');
    const { token, hash } = await createToken();
    await check(current, link);
    const { expires } = await transport
      .invite({ hash })
      .catch(async (error) => {
        if (codeOf(error).startsWith('conversation/')) throw error;
        await check(current, link);
        return transport.invite({ hash });
      });
    await check(current, link);
    const data = { v: 3, userId, home, token, expires };
    const url = invitationLink(data);
    current.invitations.push({ hash, expires, home });
    expire(current);
    await current.save();
    await check(current, link);
    return { link: url, hash, expires };
  };

  const withdraw = edit(async (current, { hash }) => {
    if (!isB64u(hash, 32)) fail('conversation/invalid');
    const item = current.invitations.find((other) => other.hash === hash);
    if (!item) fail('conversation/unknown');
    item.withdraw = true;
    return { hash };
  });

  // A home in the own network only from a node there, asked when unknown
  const invitationOf = async (current, link) => {
    const data = readInvitation(link, current.userId);
    const { endpoint } = data.home;
    if (isReachable(endpoint)) return data;
    const here = current.home ? current.home : await homeOf(current);
    if (!isReachable(endpoint, here.endpoint)) fail('conversation/invalid');
    return data;
  };

  const inspect = async (args) => {
    const data = await invitationOf(ready(args), args.link);
    return {
      peer: data.userId,
      endpoint: data.home.endpoint,
      expires: data.expires,
    };
  };

  const request = edit(async (current, args) => {
    const { link } = args;
    const data = link === undefined ? null : await invitationOf(current, link);
    if (data && args.peer !== undefined && data.userId !== args.peer) {
      fail('conversation/invalid');
    }
    const peer = data?.userId ?? args.peer;
    if (!isUserId(peer) || peer === current.userId) fail('direct/peer');
    const conversation = conversationIdOf(current.userId, peer);
    const known = current.table.get(conversation);
    if (known?.state === 'incoming' && !known.drop) {
      const other = data ? data.home : await homeOf(current);
      if (sameHome(other, known.peerHome)) return answer(current, known);
    }
    if (
      known &&
      (!data ||
        !known.accept?.sent ||
        known.changes.length ||
        known.blocked ||
        known.drop ||
        (!removed(known) && !sameHome(known.peerHome, data.home)) ||
        isBlocked(peer, current.userId))
    ) {
      fail('direct/exists');
    }
    const peerHome = data ? data.home : await homeOf(current);
    const entry = await requestOf(current, peer, peerHome, known, data?.token);
    await check(current);
    if (current.table.get(conversation) !== known) fail('direct/exists');
    if (data) {
      const { token, expires } = data;
      entry.intro = { text: entry.request.text, token, expires };
    }
    current.table.set(conversation, entry);
    expire(current);
    return entry;
  });

  const accept = edit((current, args) =>
    answer(current, entryFor(current, args)),
  );

  const drop = (state) =>
    edit(async (current, args) => {
      const entry = entryFor(current, args);
      if (entry.state !== state) fail('direct/state');
      entry.drop = true;
      delete entry.intro;
      current.nodes.close(entry.conversation);
      return { conversation: entry.conversation };
    });

  const change = async (current, pending, kind) => {
    const entry =
      pending.previous?.state === 'open' ? pending.previous : pending;
    await readBlock(entry.peer, current.userId);
    if (removed(entry) || (kind === 'remove' && isCut(entry))) {
      fail('direct/state');
    }
    const prior = entry.revision + entry.changes.length;
    const item = await signedChange(current, entry, kind, prior);
    if (pending !== current.table.get(entry.conversation) || removed(entry)) {
      fail('direct/changed');
    }
    if (entry !== pending) current.table.set(entry.conversation, entry);
    entry.changes.push(item);
    entry.blocked = kind === 'block';
    if (kind === 'remove') {
      entry.state = 'removed';
      delete entry.intro;
    }
    await cut(current, entry);
    return entry;
  };

  const policy = (kind) =>
    edit((current, args) => change(current, entryFor(current, args), kind));

  const api = {
    state: async () => view(),
    list: async () => view().conversations ?? [],
    invitations: async (args) =>
      ready(args)
        .invitations.filter((item) => !item.withdraw)
        .map(({ hash, expires }) => ({ hash, expires })),
    invite,
    withdraw,
    inspect,
    request,
    accept,
    decline: drop('incoming'),
    cancel: drop('requested'),
    block: policy('block'),
    unblock: policy('unblock'),
    remove: policy('remove'),
  };

  const notifyHomes = async (current) => {
    await homeOf(current);
    current.waitForBlocks = !blocksReady();
    if (current.waitForBlocks) return;
    const homes = new Map();
    for (const entry of current.table.values()) {
      if (!foreign(entry) || entry.intro || entry.drop || removed(entry)) {
        continue;
      }
      const { conversation } = entry;
      if (!isBlockKnown(entry.peer, current.userId)) {
        current.waitForBlocks = true;
      }
      if (route(current, conversation)) {
        homes.set(entry.peerHome.endpoint, conversation);
      }
    }
    const notify = (id) =>
      current.nodes.evidence(id).catch((error) => issue(current, error));
    await Promise.all([...homes.values()].map(notify));
    if (current === active) await current.save();
  };

  const blocksChanged = async () => {
    const current = active;
    if (!current || !blocksReady()) return;
    let changed = false;
    await edits(async () => {
      for (const entry of current.table.values()) {
        if (current !== active) return;
        if (
          entry.drop ||
          removed(entry) ||
          !isBlockKnown(entry.peer, current.userId)
        ) {
          continue;
        }
        const blocked = isBlocked(entry.peer, current.userId);
        if (blocked !== entry.personal && (blocked || entry.personal)) {
          entry.personal = blocked;
          if (entry.blocked !== blocked) {
            await change(current, entry, blocked ? 'block' : 'unblock');
          }
        } else if (entry.cut !== isCut(entry)) {
          await cut(current, entry);
        } else if (entry.request.sent && !entry.renewal && !entry.intro) {
          continue;
        }
        changed = true;
      }
      if (changed && current === active) await current.save();
    });
    if (active !== current) return;
    publish();
    if (current.waitForBlocks) await notifyHomes(current);
    if (changed) await syncConversations();
  };

  const pairsChanged = async () => {
    const current = active;
    if (!current || !blocksReady()) return;
    current.refreshPairs = true;
    await syncConversations();
  };

  const membershipChanged = async () => {
    const current = active;
    if (!current) {
      if (status.state === 'no-access') await restart();
      return;
    }
    const allowed = isFullAt(await ownState(), current.deviceId, Infinity);
    if (active !== current) return;
    current.nodes.close();
    if (!allowed) {
      await restart();
      return;
    }
    await notifyHomes(current);
  };

  const knownOfChat = (chat) => {
    if (!active || !chat.startsWith(DIRECT)) return null;
    const entry = active.table.get(chat.slice(DIRECT.length));
    if (!entry || (entry.drop && !entry.previous)) return null;
    return currentPair(entry);
  };

  const isLocal = (chat, author) => {
    if (!chat.startsWith(DIRECT) || author === active?.userId) return true;
    const entry = knownOfChat(chat);
    return entry !== null && entry.peer === author && !foreign(entry);
  };

  const remote = (chat) => {
    const entry = knownOfChat(chat);
    if (entry?.state !== 'open' || !foreign(entry)) return '';
    return entry.peerHome.replica;
  };

  const serving = async (served, userId = active?.userId) => {
    const current = active;
    if (!current || current.userId !== userId || current.served === served) {
      return;
    }
    current.served = served;
    if (!served) current.nodes.close();
    await current.save();
  };

  const blockOfChat = (chat) => {
    const entry = knownOfChat(chat);
    if (!chat.startsWith(DIRECT)) return '';
    if (!active) return 'keys/none';
    if (!active.served) return 'chat/blocked';
    if (entry?.state !== 'open' || entry.blocked) return 'chat/blocked';
    if (!isBlockKnown(entry.peer, active.userId)) return 'keys/none';
    return isCut(entry) ? 'chat/blocked' : '';
  };

  const mode = (chat) => {
    const entry = knownOfChat(chat);
    if (entry?.state !== 'open' || isCut(entry)) return 'blocked';
    return entry.limited ? 'limited' : 'open';
  };

  const closedChats = async () => {
    if (!active) return [];
    return [...active.table.values()]
      .map(currentPair)
      .filter((entry) => entry.state === 'open')
      .map((entry) => directScope(entry.conversation));
  };

  const peerMembers = async (chat) => {
    const entry = knownOfChat(chat);
    return entry?.state === 'open' && !isCut(entry)
      ? peerState(entry.peer)
      : null;
  };

  const isPeerBlocked = async (peer) => {
    if (!active || peer === active.userId) return false;
    if (!active.served) return true;
    const chat = directScope(conversationIdOf(active.userId, peer));
    const entry = knownOfChat(chat);
    return !entry || isCut(entry);
  };

  const nodes = {
    call: (...args) => ready().nodes.call(...args),
    upload: (id, task) => ready().nodes.upload(id, task),
    state: (id) => ready().nodes.state(id),
    close: (id) => active?.nodes.close(id),
  };

  return {
    api,
    nodes,
    start,
    stop,
    restart,
    membershipChanged,
    blocksChanged,
    pairsChanged,
    reconnected: syncConversations,
    syncConversations,
    state: view,
    resolve: async (id) => (active ? lookupOf(active)(id) : null),
    peerMembers,
    has: (chat) => Boolean(knownOfChat(chat)),
    mode,
    blockOfChat,
    serving,
    isLocal,
    remote,
    closedChats,
    isPeerBlocked,
  };
};

export { createDirectService };
