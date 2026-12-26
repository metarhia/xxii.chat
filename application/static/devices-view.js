import { fingerprintRows, isEventId } from './ids.js';
import { formatList, plain, t } from './locale.js';

const KIND_TEXT = new Map([
  ['full', 'account.kind.full'],
  ['storage', 'account.kind.storage'],
]);

const SYNC_TEXT = new Map([
  ['ready', 'account.sync.ready'],
  ['reading', 'account.sync.reading'],
  ['failed', 'account.sync.failed'],
]);

const STORAGE_MODES = [
  { id: 'on-demand', label: 'account.storage.onDemand' },
  { id: 'selected', label: 'account.storage.selected' },
  { id: 'full', label: 'account.storage.full' },
];

const PROFILES = [
  {
    id: 'full',
    label: 'account.profile.full',
    note: 'account.profile.full.note',
  },
  {
    id: 'lightweight',
    label: 'account.profile.lightweight',
    note: 'account.profile.lightweight.note',
  },
  {
    id: 'local',
    label: 'account.profile.local',
    note: 'account.profile.local.note',
  },
  {
    id: 'storage',
    label: 'account.profile.storage',
    note: 'account.profile.storage.note',
  },
];

const profileText = (profile) => ({
  id: profile.id,
  label: t(profile.label),
  note: t(profile.note),
});

const profileOf = (current, files) => {
  const isFull = current.kind === 'full';
  const chosen = files?.settings?.profile ?? 'full';
  const id = isFull ? chosen : 'storage';
  const found = PROFILES.find((profile) => profile.id === id) ?? null;
  return {
    current: found === null ? null : profileText(found),
    choices: isFull ? PROFILES.slice(0, 3).map(profileText) : [],
  };
};

const kindLabel = (kind) => {
  const key = KIND_TEXT.get(kind);
  return key ? t(key) : kind;
};

const removeLines = (name) => [
  t('account.remove.ask', { name }),
  t('account.remove.never'),
  t('account.remove.keys'),
];

const unlinkLines = () => [
  t('account.unlink.leave'),
  t('account.unlink.request'),
  t('account.unlink.keep'),
];

const REMINDER_KEY = 'xxii:recovery-reminder';
const LATER_MS = 7 * 24 * 60 * 60 * 1000;
const LATER_TIMES = 3;

const countOf = (value) =>
  Number.isSafeInteger(value) && value > 0 ? value : 0;

const reminderOf = (found) => ({
  started: found?.started === true,
  later: countOf(found?.later),
  until: countOf(found?.until),
});

const putOff = (reminder, now) => ({
  ...reminder,
  later: reminder.later + 1,
  until: now + LATER_MS,
});

const needsRecovery = (model, reminder, now) => {
  if (model?.status !== 'ready' || !model.recovery.canSetup) return false;
  if (model.recovery.registered || !reminder.started) return false;
  const full = model.devices.filter((device) => device.kind === 'full');
  const isPutOff = reminder.later >= LATER_TIMES || reminder.until > now;
  return full.length === 1 && !isPutOff;
};

const lostText = (changes) =>
  changes.length === 0
    ? t('account.lost.none')
    : t('account.lost.changes', { changes: formatList(changes) });

const labelOf = (device, labels) => {
  const label = labels?.[device.deviceId];
  return typeof label === 'string' && label !== '' ? label : device.name;
};

const EMPTY_OVERVIEW = {
  labels: {},
  reachable: [],
  transfer: null,
  leaves: [],
};

const deviceRow = (device, input, flags) => {
  const { identity, overview } = input;
  const isThis = device.deviceId === identity.deviceId;
  const reachable = overview.reachable.includes(device.deviceId);
  const name = labelOf(device, overview.labels);
  const label =
    !isThis && name === 'This device'
      ? plain('account.unnamed', { id: `${device.deviceId.slice(0, 8)}…` })
      : name;
  const other = !isThis && !device.admin;
  return {
    deviceId: device.deviceId,
    label,
    name: device.name,
    isRenamed: name !== device.name,
    kind: device.kind,
    kindLabel: kindLabel(device.kind),
    since: device.since,
    isThis,
    isAdmin: device.admin,
    isLinked: reachable,
    isLeaving: overview.leaves.some((it) => it.deviceId === device.deviceId),
    actions: {
      rename: flags.rename,
      remove: flags.administer && other,
      transfer: flags.transfer && other && device.kind === 'full',
    },
  };
};

const sortRows = (rows) => {
  const rank = (row) => {
    if (row.isThis) return 0;
    return row.isAdmin ? 1 : 2;
  };
  return rows.slice().sort((a, b) => rank(a) - rank(b));
};

const syncOf = (personal) => {
  const state = personal?.state ?? 'off';
  const key = SYNC_TEXT.get(state);
  return { state, text: key ? t(key) : t('account.sync.off') };
};

const recoveryOf = (membership, isAdmin) => {
  const { registered } = membership.recovery;
  const warning = registered ? '' : t('account.recovery.missing');
  return { registered, warning, canSetup: isAdmin };
};

const flagsOf = (membership, identity, personal) => {
  const isAdmin = membership.admin === identity.deviceId;
  const devices = membership.devices.length;
  return {
    isAdmin,
    administer: isAdmin,
    rename: personal?.state === 'ready',
    transfer: isAdmin && devices > 1 && membership.pending === null,
    unlink: devices > 1 && !isAdmin,
    pair: true,
  };
};

const unavailable = (membership) => ({
  status: membership?.state === 'error' ? 'error' : 'off',
  code: membership?.code ?? '',
});

const isRemoved = ({ identity, membership, upstream }) => {
  const isMember = membership.devices.some(
    (device) => device.deviceId === identity.deviceId,
  );
  return !isMember || upstream?.code === 'revoked';
};

const leavesOf = (leaves, rows) =>
  leaves.map((item) => ({
    deviceId: item.deviceId,
    time: item.time,
    label: rows.find((row) => row.deviceId === item.deviceId)?.label ?? '',
  }));

const storageModes = () =>
  STORAGE_MODES.map(({ id, label }) => ({ id, label: t(label) }));

const buildDevicesModel = (input) => {
  const { identity, membership, personal } = input;
  const overview = { ...EMPTY_OVERVIEW, ...input.overview };
  if (!identity || membership?.state !== 'ready') {
    return unavailable(membership);
  }
  if (isRemoved(input)) {
    return { status: 'revoked', code: 'revoked', userId: identity.userId };
  }
  const flags = flagsOf(membership, identity, personal);
  const context = { identity, overview };
  const rows = membership.devices.map((it) => deviceRow(it, context, flags));
  const sorted = sortRows(rows);
  const admin = rows.find((row) => row.isAdmin) ?? null;
  const current = rows.find((row) => row.isThis);
  return {
    status: 'ready',
    userId: identity.userId,
    fingerprint: identity.fingerprints.user,
    head: isEventId(membership.head) ? fingerprintRows(membership.head) : [],
    deviceId: identity.deviceId,
    admin,
    devices: sorted,
    count: rows.length,
    removed: membership.removed.length,
    can: flags,
    pending: membership.pending,
    recovery: recoveryOf(membership, flags.isAdmin),
    sync: syncOf(personal),
    profile: profileOf(current, input.files),
    storage: {
      modes: storageModes(),
      mode: input.files?.settings.mode ?? 'on-demand',
      available: input.files?.state === 'ready',
      selected: input.files?.settings.selected.kinds ?? [],
      recordings: input.files?.settings.publish.recordings ?? false,
      limit: input.files?.settings.limits.total ?? 0,
      files: input.files?.files ?? null,
    },
    transfer: overview.transfer,
    leaves: leavesOf(overview.leaves, rows),
    unlinkNote:
      flags.isAdmin && rows.length > 1 ? t('account.unlink.admin') : '',
    enrolled: identity.enrolled,
  };
};

export { unlinkLines, kindLabel, removeLines, lostText, labelOf };
export { buildDevicesModel, REMINDER_KEY, reminderOf, putOff, needsRecovery };
