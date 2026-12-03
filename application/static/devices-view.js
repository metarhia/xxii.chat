import { fingerprintRows, isEventId } from './ids.js';
import { READ_PERMS, presetPerms } from './permissions.js';

const PRESET_TEXT = new Map([
  ['interactive', 'Interactive'],
  ['storage', 'Storage'],
  ['relay', 'Relay'],
]);

const PRESET_NOTE = new Map([
  ['interactive', 'Reads and writes chats and personal data, receives calls'],
  ['storage', 'Keeps encrypted copies and cannot read them'],
  ['relay', 'Forwards encrypted traffic and cannot read it'],
  ['custom', 'Chosen permissions'],
]);

const PERM_TEXT = new Map([
  ['read-direct', 'read direct chats'],
  ['read-personal', 'read personal data'],
  ['receive-call', 'receive calls'],
  ['relay', 'relay traffic'],
  ['send-message', 'send messages'],
  ['store-ciphertext', 'store encrypted copies'],
  ['write-personal', 'write personal data'],
]);

const CHANGEABLE = ['interactive', 'storage', 'relay'];

const CONFLICT_TEXT = new Map([
  [
    'fork',
    'Two different changes to the device list were made at the same ' +
      'time. Nothing can be added, changed or revoked until you recover ' +
      'with the recovery package.',
  ],
  [
    'transfer',
    'Two devices were given administration at the same time. Nothing ' +
      'can be added, changed or revoked until you recover with the ' +
      'recovery package.',
  ],
  [
    'recovery',
    'Two recoveries were made at the same time. Nothing can be added, ' +
      'changed or revoked until you recover again with the recovery ' +
      'package.',
  ],
]);

const SYNC_TEXT = new Map([
  ['syncing', 'Synchronizing now'],
  ['offline', 'Cannot reach the server'],
  ['peer-only', 'Private delivery waits for authorized devices'],
  ['blocked', 'Blocked: this device may not sync'],
  ['failed', 'Last attempt failed'],
  ['paused', 'Personal sync is paused'],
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
    note: 'Keep authorized encrypted copies without calls or messages.',
  },
  {
    id: 'relay',
    label: 'Relay',
    note: 'Forward approved encrypted traffic without reading personal data.',
  },
];

const profileOf = (current, files) => {
  const { preset } = current;
  const isInteractive = preset === 'interactive';
  const interactive = files?.settings?.profile ?? 'full';
  const id = isInteractive ? interactive : preset;
  return {
    current: PROFILES.find((profile) => profile.id === id) ?? null,
    choices: isInteractive ? PROFILES.slice(0, 3) : [],
  };
};

const presetLabel = (preset) => PRESET_TEXT.get(preset) ?? 'Custom';

const presetNote = (preset) => PRESET_NOTE.get(preset) ?? '';

const permsText = (perms) => {
  if (perms.length === 0) return 'no permissions';
  return perms.map((perm) => PERM_TEXT.get(perm) ?? perm).join(', ');
};

const fingerprintText = (rows) => rows.join('\n');

const permsOf = (preset) => presetPerms(preset);

const reducesReadAccess = (before, after) =>
  READ_PERMS.some((perm) => before.includes(perm) && !after.includes(perm));

const REDUCE_TEXT =
  'This device loses read access. The keys are replaced, so new data is ' +
  'unreadable for it. Data it already downloaded cannot be recalled.';

const permissionsImpact = (before, preset) => {
  const after = permsOf(preset);
  const lines = [`New role: ${presetLabel(preset)}. ${presetNote(preset)}.`];
  if (reducesReadAccess(before, after)) lines.push(REDUCE_TEXT);
  return lines;
};

const REVOKE_LINES = [
  'The device is removed from the account and the keys are replaced, so ' +
    'new data is unreadable for it.',
  'Data it already downloaded cannot be recalled and nothing is wiped ' +
    'remotely. A lost device stays readable to whoever holds it.',
  'Records it wrote before the revocation may be held for your review.',
];

const revokeLines = (name) => [`Revoke ${name}?`, ...REVOKE_LINES];

const UNLINK_LINES = [
  'This device stops using the account and gets a new identity of its own.',
  'It first sends a signed request to leave. The managing device shows ' +
    'it and can revoke this device with one click. Until it does, the ' +
    'other devices still list this one.',
  'Nothing is deleted on this device or on the other devices. Messages ' +
    'and files stay here but the account data is not used any more.',
];

const ADMIN_UNLINK_NOTE =
  'The managing device cannot be unlinked. Hand management over to ' +
  'another device first, or revoke the other devices.';

const REVOKE_REASONS = [
  { value: 'lost', label: 'Lost or stolen' },
  { value: 'compromised', label: 'Compromised' },
  { value: 'retired', label: 'No longer used' },
  { value: 'other', label: 'Other' },
];

const HELD_NOTE =
  'Changes from revoked devices are held for review outside your chats and ' +
  'settings. Device timestamps are unverified.';

const DESTRUCTIVE_NOTE =
  'This record deletes or resets something. Reapplying it does that on ' +
  'every device.';

const heldLines = (found) => {
  const lines = [];
  lines.push(`Kind: ${found.kind}. ${found.summary ?? ''}`.trim());
  lines.push(
    `Written by device ${found.author.name ?? found.author.deviceId}.`,
  );
  const claimed = found.claimed.time;
  const time = claimed === null ? 'no time' : new Date(claimed).toISOString();
  lines.push(`It claims the time ${time}, which is not verified.`);
  lines.push(`Held because: ${found.reason}.`);
  if (['delete', 'settings', 'reset'].includes(found.kind)) {
    lines.push(DESTRUCTIVE_NOTE);
  }
  return lines;
};

const isDestructiveKind = (kind) =>
  ['delete', 'settings', 'reset'].includes(kind);

const labelOf = (device, labels) => {
  const label = labels?.[device.deviceId];
  return typeof label === 'string' && label !== '' ? label : device.name;
};

const timeOrNull = (value) => (Number.isFinite(value) && value > 0 ? value : 0);

const EMPTY_OVERVIEW = {
  labels: {},
  peers: [],
  reachable: [],
  quarantine: { wired: false, items: [] },
  transfer: null,
  leaves: [],
};

const deviceRow = (device, input, flags) => {
  const { identity, overview } = input;
  const isThis = device.deviceId === identity.deviceId;
  const peer = overview.peers.find((it) => it.deviceId === device.deviceId);
  const reachable = overview.reachable.includes(device.deviceId);
  const name = labelOf(device, overview.labels);
  const label =
    !isThis && name === 'This device'
      ? `Device ${device.deviceId.slice(0, 8)}…`
      : name;
  const other = !isThis && !device.admin;
  const canChange = flags.administer && other;
  return {
    deviceId: device.deviceId,
    label,
    name: device.name,
    isRenamed: name !== device.name,
    kind: device.kind,
    perms: device.perms,
    preset: device.preset,
    presetLabel: presetLabel(device.preset),
    permsText: permsText(device.perms),
    history: device.history,
    since: device.since,
    isThis,
    isAdmin: device.admin,
    isLinked: reachable,
    isLeaving: overview.leaves.some((it) => it.deviceId === device.deviceId),
    lastSync: timeOrNull(peer?.last),
    actions: {
      rename: flags.rename,
      permissions: canChange,
      revoke: canChange,
      transfer: flags.transfer && other && device.preset === 'interactive',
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
  const sync = personal?.sync ?? null;
  if (personal?.state !== 'ready') {
    return {
      state: personal?.state ?? 'off',
      text: 'Not synchronizing',
      at: 0,
    };
  }
  if (sync === null) {
    return { state: 'local', text: 'Synchronization is not connected', at: 0 };
  }
  const known = SYNC_TEXT.get(sync.state);
  const text = known ?? 'Last round finished without errors';
  return { state: sync.state, text, at: timeOrNull(sync.at) };
};

const conflictOf = (conflict) => {
  if (conflict === null) return null;
  const text = CONFLICT_TEXT.get(conflict.kind) ?? CONFLICT_TEXT.get('fork');
  return { kind: conflict.kind, title: 'Device list conflict', text };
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
  const isMutable = membership.mutable && !membership.relinquished;
  const administer = isAdmin && isMutable && membership.conflict === null;
  const devices = membership.devices.length;
  return {
    isAdmin,
    administer,
    rename: personal?.state === 'ready',
    transfer: administer && devices > 1 && membership.pending === null,
    unlink: devices > 1 && !isAdmin,
    pair: true,
  };
};

const unavailable = (membership) => ({
  status: membership?.state === 'error' ? 'error' : 'off',
  code: membership?.code ?? '',
});

const isRemoved = ({ identity, membership, personal, upstream }) => {
  const isMember = membership.devices.some(
    (device) => device.deviceId === identity.deviceId,
  );
  const isBlocked = personal?.sync?.code === 'auth/revoked';
  return !isMember || isBlocked || upstream?.code === 'revoked';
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
    gen: membership.gen,
    epoch: membership.epoch,
    admin,
    devices: sorted,
    count: rows.length,
    revoked: membership.revoked.length,
    can: flags,
    conflict: conflictOf(membership.conflict),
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
    quarantine: overview.quarantine,
    transfer: overview.transfer,
    leaves: leavesOf(overview.leaves, rows),
    unlinkNote: flags.isAdmin && rows.length > 1 ? ADMIN_UNLINK_NOTE : '',
    enrolled: identity.enrolled,
  };
};

export { CHANGEABLE, STORAGE_MODES, UNLINK_LINES, REDUCE_TEXT };
export { ADMIN_UNLINK_NOTE, REVOKE_REASONS, HELD_NOTE };
export { heldLines, isDestructiveKind };
export { presetLabel, presetNote, permsText, permsOf, fingerprintText };
export { reducesReadAccess, permissionsImpact, revokeLines, labelOf };
export { buildDevicesModel };
