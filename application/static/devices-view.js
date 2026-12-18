import { fingerprintRows, isEventId } from './ids.js';

const KIND_TEXT = new Map([
  ['full', 'Reads everything'],
  ['storage', 'Keeps encrypted copies'],
]);

const SYNC_TEXT = new Map([
  ['ready', 'Personal data is up to date'],
  ['reading', 'Reading personal data'],
  ['failed', 'Personal data could not be read'],
]);

const STORAGE_MODES = [
  { id: 'on-demand', label: 'On demand' },
  { id: 'selected', label: 'Selected file types' },
  { id: 'full', label: 'Full copy' },
];

const PROFILES = [
  {
    id: 'full',
    label: 'Full',
    note: 'Sync personal data and conversations. Keep file content you open.',
  },
  {
    id: 'lightweight',
    label: 'Lightweight',
    note: 'Sync chats and personal data. Stream files with minimal caching.',
  },
  {
    id: 'local',
    label: 'Local',
    note: 'Keep personal changes here until you resume personal sync.',
  },
  {
    id: 'storage',
    label: 'Storage',
    note: 'Keep encrypted copies without reading them.',
  },
];

const profileOf = (current, files) => {
  const isFull = current.kind === 'full';
  const chosen = files?.settings?.profile ?? 'full';
  const id = isFull ? chosen : 'storage';
  return {
    current: PROFILES.find((profile) => profile.id === id) ?? null,
    choices: isFull ? PROFILES.slice(0, 3) : [],
  };
};

const kindLabel = (kind) => KIND_TEXT.get(kind) ?? kind;

const REMOVE_LINES = [
  'It can not come back: a removed device is never added again. For ' +
    'fewer rights, start it over as a new device and add that one.',
  'The keys are replaced, so it can not read what comes later. What it ' +
    'already downloaded can not be recalled, and nothing is wiped on it.',
];

const removeLines = (name) => [`Remove ${name}?`, ...REMOVE_LINES];

const UNLINK_LINES = [
  'This device stops using the account and gets a new identity of its own.',
  'It first sends a signed request to leave. The managing device shows ' +
    'it and can remove this device with one click. Until it does, the ' +
    'other devices still list this one.',
  'Nothing is deleted on this device or on the other devices. Messages ' +
    'and files stay here but the account data is not used any more.',
];

const ADMIN_UNLINK_NOTE =
  'The managing device cannot be unlinked. Hand management over to ' +
  'another device first, or remove the other devices.';

const LOST_TEXT = 'Another device of your account changed the devices first';
const LOST_END = 'yours was not applied.';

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
    ? `${LOST_TEXT}; ${LOST_END}`
    : `${LOST_TEXT}: ${changes.join(', ')}; ${LOST_END}`;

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
      ? `Device ${device.deviceId.slice(0, 8)}…`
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
  return { state, text: SYNC_TEXT.get(state) ?? 'Not synchronizing' };
};

const recoveryOf = (membership, isAdmin) => {
  const { registered } = membership.recovery;
  const warning = registered
    ? ''
    : 'No recovery package exists. If the managing device is lost or ' +
      'compromised, this account cannot be recovered.';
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
      modes: STORAGE_MODES,
      mode: input.files?.settings.mode ?? 'on-demand',
      available: input.files?.state === 'ready',
      selected: input.files?.settings.selected.kinds ?? [],
      recordings: input.files?.settings.publish.recordings ?? false,
      limit: input.files?.settings.limits.total ?? 0,
      files: input.files?.files ?? null,
    },
    transfer: overview.transfer,
    leaves: leavesOf(overview.leaves, rows),
    unlinkNote: flags.isAdmin && rows.length > 1 ? ADMIN_UNLINK_NOTE : '',
    enrolled: identity.enrolled,
  };
};

export { UNLINK_LINES, kindLabel, removeLines, lostText, labelOf };
export { buildDevicesModel, REMINDER_KEY, reminderOf, putOff, needsRecovery };
