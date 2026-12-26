import { isUserId, peersOf } from './ids.js';
import { chatOf, isRostered } from './chat-entry.js';
import { isDirectScope, personalScope } from './scopes.js';

const SYNC_TEXT_MAX = 524288;
const LIMITS = { own: 6, accounts: 8, devices: 2, group: 4, demand: 4 };
const LINK_LIMIT =
  LIMITS.own + LIMITS.accounts * LIMITS.devices + LIMITS.group + LIMITS.demand;

const hasTurn = (servers) =>
  servers?.some(({ urls }) =>
    [urls].flat().some((url) => /^turns?:/i.test(url)),
  ) ?? false;

const canConnect = (configuration) =>
  configuration !== null &&
  (configuration?.iceTransportPolicy !== 'relay' ||
    hasTurn(configuration.iceServers));

const kindOf = (chat) => {
  try {
    return chatOf(chat);
  } catch {
    return null;
  }
};

const meshScope = (text) => {
  if (typeof text !== 'string') return null;
  if (text.startsWith('account:')) {
    const userId = text.slice(8);
    return isUserId(userId) ? { text, kind: 'account', users: [userId] } : null;
  }
  if (isRostered(text)) return { text, kind: 'group', users: null };
  const found = kindOf(text);
  if (found?.kind !== 'direct') return null;
  const { low, high } = peersOf(found.id);
  return { text, kind: 'direct', users: [low, high] };
};

const accountScope = (userId) => `account:${userId}`;

// A group admits only an account on the roster this device verified
const admits = (scope, local, userId, member = null) => {
  const found = meshScope(scope);
  if (found === null || local === null) return false;
  if (found.kind === 'account') {
    return found.users[0] === local.userId && userId === local.userId;
  }
  if (found.kind === 'group') return member !== null;
  return found.users.includes(local.userId) && found.users.includes(userId);
};

const distance = (left, right) => {
  let text = '';
  for (let i = 0; i < left.length; i += 8) {
    const a = parseInt(left.slice(i, i + 8), 16);
    const b = parseInt(right.slice(i, i + 8), 16);
    text += ((a ^ b) >>> 0).toString(16).padStart(8, '0');
  }
  return text;
};

const nearest = (deviceId, devices) =>
  devices
    .map((device) => ({ device, far: distance(deviceId, device.peer) }))
    .toSorted((a, b) => (a.far < b.far ? -1 : 1))
    .map(({ device }) => device);

const createPlan = (local, linked) => {
  const plan = new Map();
  const counts = { account: 0, direct: 0, group: 0, demand: 0 };
  const accounts = new Set();
  const add = (device, scope, reason) => {
    plan.set(device.peer, { scope, reason, userId: device.userId });
    counts[reason]++;
  };
  const free = (device) =>
    device.peer !== local.deviceId &&
    device.status !== 'offline' &&
    !plan.has(device.peer);
  const order = (devices) => {
    const sorted = nearest(local.deviceId, devices);
    const isLinked = (device) => linked.has(device.peer);
    return [...sorted.filter(isLinked), ...sorted.filter((d) => !isLinked(d))];
  };
  return { plan, counts, accounts, add, free, order };
};

const planOwn = (state, local, lists) => {
  const scope = accountScope(local.userId);
  const devices = (lists.get(scope) ?? []).filter(state.free);
  const own = devices.filter((device) => device.userId === local.userId);
  for (const device of state.order(own).slice(0, LIMITS.own)) {
    state.add(device, scope, 'account');
  }
};

const planDirect = (state, local, lists, scopes) => {
  for (const scope of scopes) {
    if (state.accounts.size >= LIMITS.accounts) return;
    const found = meshScope(scope);
    if (found?.kind !== 'direct') continue;
    const other = found.users.find((userId) => userId !== local.userId);
    if (other === undefined || state.accounts.has(other)) continue;
    const listed = (lists.get(scope) ?? []).filter(state.free);
    const theirs = listed.filter((device) => device.userId === other);
    if (theirs.length === 0) continue;
    state.accounts.add(other);
    const chosen = state.order(theirs).slice(0, LIMITS.devices);
    for (const device of chosen) state.add(device, scope, 'direct');
  }
};

const planGroup = (state, local, lists, scopes) => {
  for (const scope of scopes) {
    if (meshScope(scope)?.kind !== 'group') continue;
    const listed = lists.get(scope) ?? [];
    const members = new Set([local.userId]);
    for (const device of listed) {
      if (state.plan.has(device.peer)) members.add(device.userId);
    }
    for (const device of state.order(listed.filter(state.free))) {
      const isFull = members.size > LIMITS.group;
      if (isFull || state.counts.group >= LIMITS.group) break;
      if (members.has(device.userId)) continue;
      members.add(device.userId);
      state.add(device, scope, 'group');
    }
  }
};

const planDemand = (state, local, lists, scopes) => {
  for (const scope of scopes) {
    const listed = (lists.get(scope) ?? []).filter(state.free);
    const others = listed.filter((device) => device.userId !== local.userId);
    for (const device of state.order(others)) {
      if (state.counts.demand >= LIMITS.demand) return;
      state.add(device, scope, 'demand');
    }
  }
};

const verifiedLists = (lists, members) => {
  const verified = new Map();
  for (const [scope, devices] of lists) {
    const isGroup = meshScope(scope)?.kind === 'group';
    const names = members.get(scope) ?? new Set();
    const isNamed = (device) => !isGroup || names.has(device.userId);
    verified.set(scope, devices.filter(isNamed));
  }
  return verified;
};

const planLinks = (options) => {
  const { local, screen = [], recent = [], demand = [] } = options;
  const lists = verifiedLists(options.lists, options.members ?? new Map());
  const state = createPlan(local, options.linked ?? new Set());
  planOwn(state, local, lists);
  const directs = [...new Set([...screen, ...recent])];
  planDirect(state, local, lists, directs);
  planGroup(state, local, lists, screen);
  planDemand(state, local, lists, demand);
  return state.plan;
};

const reasonOf = (scope, kept) => {
  const found = meshScope(scope);
  if (found === null) return '';
  if (found.kind === 'account') return 'account';
  return kept.includes(scope) ? found.kind : 'demand';
};

const CAPS = {
  account: LIMITS.own,
  direct: LIMITS.accounts * LIMITS.devices,
  group: LIMITS.group,
  demand: LIMITS.demand,
};

const refusalOf = (input) => {
  const { scope, local, userId, member = null } = input;
  const { accepted, kept, counts } = input;
  if (!admits(scope, local, userId, member)) return 'mesh/scope';
  const reason = reasonOf(scope, kept);
  if (reason !== 'account' && !accepted.has(scope)) return 'mesh/scope';
  if (isDirectScope(scope) && counts.devices >= LIMITS.devices) {
    return 'mesh/limit';
  }
  return counts[reason] >= CAPS[reason] ? 'mesh/limit' : '';
};

const mayRead = ({ local, peer, chat, member = null }) => {
  if (local === null || peer === null) return false;
  const isOwn = peer.userId === local.userId;
  if (chat === personalScope(local.userId)) {
    return isOwn && peer.kind === 'full';
  }
  if (isRostered(chat)) return member !== null;
  const found = kindOf(chat);
  if (found === null) return false;
  if (found.kind !== 'direct') return isOwn;
  const { low, high } = peersOf(found.id);
  const pair = [low, high];
  return pair.includes(local.userId) && pair.includes(peer.userId);
};

export { canConnect, hasTurn };
export { SYNC_TEXT_MAX, LIMITS, LINK_LIMIT };
export { meshScope, accountScope, admits };
export { planLinks, reasonOf, refusalOf, mayRead };
