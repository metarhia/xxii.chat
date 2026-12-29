import { chunksOf } from './metautil.js';
import { fail } from './canonical.js';
import { chatOf, checkFounding } from './chat-entry.js';
import { isListed, isRostered } from './chat-entry.js';
import { randomId } from './ids.js';
import { membersRule } from './chat-states.js';
import { queryPage } from './query-pages.js';
import { productRecord } from './storage-schema.js';

const MEMBER = 'chat-member';
const GROUP = 'chat-group';
const MEMBER_PAGE = 64;
const MEMBERS_PAGE = 256;
const LEADERS = ['owner', 'admin'];
const REPAIR_MS = 30000;

const bySeq = (a, b) => a.seq - b.seq;

const isClosedGroup = (chat) => {
  const { kind, mode } = chatOf(chat);
  return kind === 'chat' && mode === 'closed';
};

// The roster of each group as this device verified it from the `members`
// entries, the spans of its leaders and the group's `about`
const createChatRoster = (options) => {
  const { storage, products, lockOf, once, session, changed } = options;
  const { call, isOnline, quietly, readHead, changeHead, storedAt } = options;
  const { dropRecord, dropScope, epochOf } = options;
  const { parsedOf, checkEntry, openBody, verifiedAt } = options;
  const { fetchFound, tell, files, notedMembers = () => {} } = options;
  const { rostered = () => {} } = options;

  const memberScope = (chat) => `local:${MEMBER}:${chat}`;

  const groupScope = (chat) => `local:${GROUP}:${chat}`;

  const blankGroup = () => ({
    roster: 0,
    owners: 0,
    members: 0,
    newest: 0,
    problem: '',
    leaders: {},
    writers: '',
  });

  // From which to which position each account led the group; `to` 0 is
  // still leading
  const noteLeader = (leaders, userId, isLeading, seq) => {
    const spans = leaders[userId] ?? [];
    const last = spans.at(-1);
    const isOpen = last !== undefined && last.to === 0;
    if (isLeading === isOpen) return leaders;
    const next = isLeading
      ? spans.concat([{ from: seq, to: 0 }])
      : spans.slice(0, -1).concat([{ from: last.from, to: seq }]);
    return { ...leaders, [userId]: next };
  };

  const ledAt = (group, userId, seq) => {
    const spans = group.leaders[userId] ?? [];
    const isIn = ({ from, to }) => from < seq && (to === 0 || seq < to);
    return spans.some(isIn);
  };

  const readGroup = async (chat) => {
    const options = { entity: GROUP, scope: groupScope(chat) };
    const row = await products.read(chat, options);
    return row === null ? blankGroup() : row.data;
  };

  const leadsAt = async (chat, userId, seq) => {
    const group = await readGroup(chat);
    const isReached = seq <= group.roster || group.newest <= group.roster;
    if (group.roster === 0 || group.problem !== '' || !isReached) return null;
    return ledAt(group, userId, seq);
  };

  const readMember = async (chat, userId) => {
    const options = { entity: MEMBER, scope: memberScope(chat) };
    const row = await products.read(userId, options);
    return row === null ? null : row.data;
  };

  // Keys of a closed group from before joining are never given: such
  // entries are not asked for again
  const joinedAt = async (current, chat) => {
    if (!isClosedGroup(chat)) return 0;
    const own = await readMember(chat, current.userId);
    if (own !== null) return own.since;
    return (await readHead(current, chat)).since;
  };

  const memberPage = async (chat, after, limit) => {
    const scope = memberScope(chat);
    const query = { entity: MEMBER, scope, sort: 'userId', limit };
    if (after !== '') query.where = { userId: { gt: after } };
    const page = await queryPage(storage, query, {});
    const items = [];
    for (const item of page.items) {
      const row = productRecord(item);
      if (row !== null) items.push(row.data);
    }
    const next = page.items.length === limit ? items.at(-1).userId : null;
    return { items, next };
  };

  const membersNamed = async (chat, author, body) => {
    const named = [author, ...body.remove];
    for (const item of body.add) named.push(item.userId);
    const found = new Map();
    for (const userId of named) {
      const member = await readMember(chat, userId);
      if (member !== null) found.set(userId, member);
    }
    return found;
  };

  // The first `members` entry founds the chat: its id is the founding's
  // hash, so the settings it names hold for good
  const foundingOf = (chat, parsed) =>
    checkFounding(chat, parsed.header, parsed.body).catch(() => null);

  // The roster on the device comes from verified `members` entries only
  const applyMembers = async (chat, group, parsed, seq) => {
    const author = parsed.header.userId;
    const { body } = parsed;
    const isFirst = body.prior === 0;
    const founding = isFirst ? await foundingOf(chat, parsed) : null;
    if (isFirst && founding === null) {
      return { ...group, problem: 'entry/founding' };
    }
    const writers = founding?.writers ?? group.writers;
    const named = await membersNamed(chat, author, body);
    const roles = new Map();
    for (const [userId, member] of named) roles.set(userId, member.role);
    const check = membersRule({ roles, owners: group.owners }, author, body);
    if (check.code !== '') return { ...group, problem: check.code };
    const scope = memberScope(chat);
    let { leaders, members } = group;
    for (const { userId, role } of body.add) {
      const known = named.get(userId) ?? null;
      const since = known?.since ?? seq;
      const by = known?.by ?? author;
      const data = { userId, account: userId, chat, role, at: seq, since, by };
      await products.set(MEMBER, scope, userId, data);
      leaders = noteLeader(leaders, userId, LEADERS.includes(role), seq);
      if (known === null) members++;
    }
    for (const userId of body.remove) {
      await dropRecord(MEMBER, scope, userId);
      leaders = noteLeader(leaders, userId, false, seq);
      if (roles.has(userId)) members--;
    }
    const { owners } = check;
    return { ...group, roster: seq, owners, members, leaders, writers };
  };

  const isAdding = (current, chat, parsed) =>
    isClosedGroup(chat) &&
    parsed.header.deviceId === current.deviceId &&
    parsed.body.add.length > 0;

  // A walk that began before `forget` of its chat writes nothing
  const isForgotten = (current, chat, epoch) =>
    epochOf(current, chat) !== epoch;

  // How a walk without a chain ended, unless a newer number came meanwhile
  const endWalk = (current, chat, newest, epoch, change) =>
    lockOf(
      current.groups,
      chat,
    )(async () => {
      if (isForgotten(current, chat, epoch)) return;
      const group = await readGroup(chat);
      if (group.newest !== newest) return;
      const next = { ...group, ...change };
      await products.set(GROUP, groupScope(chat), chat, next);
      if (next.problem !== group.problem) rostered(current, chat);
    });

  // An entry whose author is not known yet becomes a hint for the walk
  const membersIn = async (current, chat, entries) => {
    const found = [];
    let hint = 0;
    for (const entry of entries) {
      if (entry.erased) continue;
      const { header } = parsedOf(entry);
      if (header.type !== 'members') continue;
      const parsed = await checkEntry(current, chat, entry).catch(() => null);
      if (parsed !== null) found.push({ parsed, seq: entry.seq });
      else hint = Math.max(hint, entry.seq);
    }
    return { found, hint };
  };

  const isLeader = async (chat, userId) => {
    const member = await readMember(chat, userId);
    return LEADERS.includes(member?.role);
  };

  const noGroup = {
    role: null,
    about: null,
    by: '',
    since: 0,
    addedAt: 0,
    members: 0,
    writers: 'all',
  };

  // The node gives up to 64 `members` entries of the chain at once
  const rosterAt = async (current, chat, seq, known) => {
    const stored = await storedAt(chat, seq);
    if (stored !== null || !isOnline()) return stored;
    const args = { chat, before: seq + 1, after: known };
    await quietly(fetchFound(current, chat, 'roster', args));
    return storedAt(chat, seq);
  };

  // The author is checked as present in the period of the entry, also a
  // former member
  const memberEntry = async (current, chat, seq, known) => {
    const entry = await rosterAt(current, chat, seq, known);
    if (entry === null || entry.erased) return null;
    return checkEntry(current, chat, entry).catch(() => null);
  };

  // Only positions are kept on the walk back, entries are read again; null
  // when an entry names no earlier one, so no chain leads to the founding
  const rosterChain = async (current, chat, from, known, epoch) => {
    const seqs = [];
    let seq = from;
    while (seq > known) {
      if (isForgotten(current, chat, epoch)) return [];
      const parsed = await memberEntry(current, chat, seq, known);
      if (parsed?.header.type !== 'members') return [];
      const { prior } = parsed.body;
      if (prior >= seq) return null;
      seqs.push(seq);
      seq = prior;
    }
    return seq === known ? seqs.reverse() : [];
  };

  // Of a request whose roster is not read only the adder's `about` counts
  const openAbout = async (current, chat, about, by = '') => {
    const cached = current.abouts.get(chat);
    if (cached?.seq === about.seq) return cached.body;
    const parsed = await verifiedAt(current, chat, about.seq);
    const { header } = parsed ?? { header: null };
    if (header?.type !== 'about' || header.opId !== about.op) return null;
    const group = await readGroup(chat);
    const isLed = by === '' ? ledAt(group, header.userId, about.seq) : false;
    if (!isLed && header.userId !== by) return null;
    const body = await openBody(current, chat, parsed, new Set());
    if (body === null) return null;
    if (isLed) current.abouts.set(chat, { seq: about.seq, body });
    return body;
  };

  // After an addition the closed group's `about` is written again with
  // the new key, once per roster; without its key yet, at the next pass
  const repairAbout = async (current, chat) => {
    const head = await readHead(current, chat);
    const group = await readGroup(chat);
    const isOld = head.about !== null && head.about.seq < group.roster;
    if (!isOld || current.repaired.get(chat) === group.roster) return;
    const isLeading = await isLeader(chat, current.userId);
    if (!isLeading) return;
    const body = await openAbout(current, chat, head.about);
    const isDone = current.repaired.get(chat) === group.roster;
    if (body === null || isDone) return;
    current.repaired.set(chat, group.roster);
    const { picture } = body;
    const named = { ...picture, operation: head.about.op };
    const kept = picture === undefined ? [] : [await files.copy(chat, named)];
    const opId = randomId();
    const { deviceId } = current;
    const target = head.about.op;
    const item = { opId, chat, type: 'about', body, files: kept, deviceId };
    Object.assign(item, { target, auto: true });
    if (kept.length > 0) await files.claim(chat, opId, kept);
    try {
      await current.outbox.add(item);
    } catch (error) {
      if (kept.length > 0) await files.release(chat, opId, kept);
      throw error;
    }
  };

  // Other owners and admins give the adding device time first
  const repairLater = (current, chat) => {
    if (current.repairs.has(chat)) return;
    const timer = setTimeout(() => {
      current.repairs.delete(chat);
      if (!current.closed) quietly(repairAbout(current, chat));
    }, REPAIR_MS);
    current.repairs.set(chat, timer);
  };

  // `members` entries apply in the order of `prior`; a gap waits for the
  // walk back from the newest one
  const learnRoster = (current, chat, found, epoch) =>
    lockOf(
      current.groups,
      chat,
    )(async () => {
      let group = await readGroup(chat);
      if (isForgotten(current, chat, epoch)) return group;
      const { roster: before, problem } = group;
      let isAdded = false;
      for (const { parsed, seq } of found.sort(bySeq)) {
        if (group.problem !== '' || seq <= group.roster) continue;
        if (parsed.body.prior !== group.roster) {
          group = { ...group, newest: Math.max(group.newest, seq) };
          continue;
        }
        group = await applyMembers(chat, group, parsed, seq);
        notedMembers(chat, seq);
        if (isAdding(current, chat, parsed)) isAdded = true;
      }
      await products.set(GROUP, groupScope(chat), chat, group);
      if (group.roster !== before) {
        changed(chat);
        tell(current, chat);
      }
      const isWhole = group.newest <= group.roster;
      const isLearned = group.roster !== before && isWhole;
      if (isLearned || group.problem !== problem) rostered(current, chat);
      if (isAdded) quietly(repairAbout(current, chat));
      return group;
    });

  const applyChain = async (current, chat, seqs, known, epoch) => {
    for (const part of chunksOf(seqs, MEMBER_PAGE)) {
      const found = [];
      for (const seq of part) {
        if (isForgotten(current, chat, epoch)) return;
        const parsed = await memberEntry(current, chat, seq, known);
        if (parsed === null) return;
        found.push({ parsed, seq });
      }
      await learnRoster(current, chat, found, epoch);
    }
  };

  // A newcomer or a device behind walks the `members` entries back from
  // the newest: the cost grows with the changes of the members
  const catchUpRoster = (current, chat) =>
    once(current, `roster ${chat}`, async () => {
      const epoch = epochOf(current, chat);
      const group = await readGroup(chat);
      if (group.newest <= group.roster || group.problem !== '') return;
      const { newest, roster } = group;
      const seqs = await rosterChain(current, chat, newest, roster, epoch);
      if (seqs?.length > 0) {
        await applyChain(current, chat, seqs, roster, epoch);
        return;
      }
      // A number that leads to no chain waits for the next one
      const change =
        seqs === null ? { problem: 'entry/founding' } : { newest: roster };
      await endWalk(current, chat, newest, epoch, change);
    });

  const noteRoster = (current, chat, newest) =>
    lockOf(
      current.groups,
      chat,
    )(async () => {
      const group = await readGroup(chat);
      if (newest <= Math.max(group.newest, group.roster)) return;
      const next = { ...group, newest };
      await products.set(GROUP, groupScope(chat), chat, next);
      quietly(catchUpRoster(current, chat));
    });

  const newestAbout = (entries) => {
    let newest = null;
    for (const entry of entries) {
      if (entry.erased) continue;
      const { header } = parsedOf(entry);
      const isAbout = header.type === 'about';
      if (isAbout && entry.seq > (newest?.seq ?? 0)) newest = entry;
    }
    return newest;
  };

  // A stored `about` of a leader names the group without the node's head,
  // which tells `about` only with a role
  const learnAbout = async (current, chat, entries) => {
    const entry = newestAbout(entries);
    if (entry === null) return false;
    const head = await readHead(current, chat);
    if (entry.seq <= (head.about?.seq ?? 0)) return false;
    const parsed = await checkEntry(current, chat, entry).catch(() => null);
    if (parsed === null) return false;
    const isLed = await leadsAt(chat, parsed.header.userId, entry.seq);
    if (isLed !== true) return false;
    const about = { seq: entry.seq, op: parsed.header.opId };
    const isNewer = (known) => entry.seq > (known.about?.seq ?? 0);
    const next = (known) => (isNewer(known) ? { ...known, about } : known);
    await changeHead(current, chat, next);
    tell(current, chat);
    return true;
  };

  const learnGroup = async (current, chat, entries) => {
    if (!isListed(chat)) return;
    const { found, hint } = await membersIn(current, chat, entries);
    const isAdded = found.some(({ parsed }) => isAdding(current, chat, parsed));
    if (found.length > 0) {
      const epoch = epochOf(current, chat);
      const group = await learnRoster(current, chat, found, epoch);
      if (group.newest > group.roster) quietly(catchUpRoster(current, chat));
    }
    if (hint > 0) await noteRoster(current, chat, hint);
    const isNamed = await learnAbout(current, chat, entries);
    if (isNamed && isAdded) quietly(repairAbout(current, chat));
  };

  const learnBy = async (current, head) => {
    const parsed = await verifiedAt(current, head.chat, head.since);
    if (parsed?.header.type !== 'members') return '';
    const isOwn = (item) => item.userId === current.userId;
    if (!parsed.body.add.some(isOwn)) return '';
    const by = parsed.header.userId;
    await changeHead(current, head.chat, (known) =>
      known.since === head.since ? { ...known, by } : known,
    );
    return by;
  };

  const aboutOf = async (current, chat, known, by) => {
    if (known === null) return null;
    const body = await openAbout(current, chat, known, by);
    return body === null ? null : { ...body, op: known.op };
  };

  // The node time of the `members` entry that added the account
  const addedAt = async (chat, since) => {
    if (since === 0) return 0;
    const entry = await storedAt(chat, since);
    return entry?.period ?? 0;
  };

  const groupSummary = async (current, head, isRequest = false) => {
    if (!isListed(head.chat)) return noGroup;
    const own = isRequest ? null : await readMember(head.chat, current.userId);
    const kept = own?.role ?? head.role;
    const role = head.removed ? null : kept;
    const since = own?.since ?? head.since;
    const isUnknown = own === null && head.by === '' && head.since > 0;
    const keptBy = own?.by ?? head.by;
    const by = isUnknown ? await learnBy(current, head) : keptBy;
    const isNamed = !isRequest || by !== '';
    const known = isNamed ? head.about : null;
    const about = await aboutOf(current, head.chat, known, isRequest ? by : '');
    const group = await readGroup(head.chat);
    const { members } = group;
    const writers = group.writers || 'all';
    const added = await addedAt(head.chat, since);
    return { role, about, by, since, addedAt: added, members, writers };
  };

  const localMembers = async (chat, after) => {
    const page = await memberPage(chat, after ?? '', MEMBERS_PAGE);
    const items = page.items.map(({ userId, role, at, since }) => ({
      userId,
      role,
      at,
      since,
    }));
    return { items, next: page.next };
  };

  const listMembers = async (args) => {
    const current = session();
    const { chat, after } = args ?? {};
    const isAfter = after === undefined || typeof after === 'string';
    if (!isRostered(chat) || !isAfter) fail('chat/invalid');
    if (isOnline()) {
      const asked = call(current, 'members', { chat, after });
      const reply = await quietly(asked);
      if (reply !== false) return { items: reply.items, next: reply.next };
    }
    return localMembers(chat, after);
  };

  // P6: the verified member record of a group, null for others
  const peerMember = async (chat, userId) => {
    if (!isRostered(chat)) return null;
    const member = await readMember(chat, userId);
    return member === null ? null : { role: member.role, since: member.since };
  };

  const forget = async (current, chat) => {
    await dropScope(MEMBER, memberScope(chat));
    await dropScope(GROUP, groupScope(chat));
    current.abouts.delete(chat);
    current.repaired.delete(chat);
  };

  return {
    readGroup,
    leadsAt,
    readMember,
    memberPage,
    joinedAt,
    learnGroup,
    noteRoster,
    catchUpRoster,
    repairLater,
    groupSummary,
    learnBy,
    listMembers,
    peerMember,
    forget,
  };
};

export { createChatRoster, isClosedGroup, MEMBER_PAGE };
