const ERRORS = new Map([
  ['pairing/sas', 'The codes did not match. Pairing was cancelled.'],
  ['pairing/expired', 'The invitation expired.'],
  ['pairing/cancelled', 'Pairing was cancelled.'],
  ['pairing/offline', 'This device is not connected to the server.'],
  ['auth/required', 'This device is not signed in to the server yet.'],
  ['pairing/unavailable', 'No invitation matches. It may have expired.'],
  ['pairing/timeout', 'The other device did not answer in time.'],
  ['pairing/limit', 'Too many pairing attempts. Try again later.'],
  ['pairing/busy', 'Another pairing is already in progress.'],
  ['pairing/stale-head', 'The group of devices changed. Start again.'],
  [
    'entry/prior',
    'Another device of your account changed the devices first; ' +
      'this device was not added. Try again with a new invitation.',
  ],
  ['account/known-device', 'A removed device can not come back.'],
  ['pairing/writer', 'This device can not add devices yet. Try again soon.'],
  ['pairing/reader', 'This device can not read the account yet. Try again.'],
  [
    'pairing/kind',
    'Choose whether it reads everything or only keeps encrypted copies.',
  ],
  [
    'pairing/descriptor',
    'The other device sent other keys than it showed. Start again.',
  ],
  ['pairing/not-admin', 'Only the managing device can add devices.'],
  ['pairing/same-user', 'This device already belongs to that user.'],
  ['invite/other', 'The invitation was made on another address.'],
  ['invite/origin', 'The invitation was made on another address.'],
  ['invite/expired', 'The invitation expired.'],
  ['invite/format', 'This is not an invitation.'],
  ['invite/code', 'The code has eight digits.'],
  ['enroll/not-member', 'The other device did not add this device.'],
  ['enroll/descriptor', 'The other device described this device wrongly.'],
  ['enroll/destination', 'The account differs from the approved invitation.'],
  [
    'pairing/merge-unavailable',
    'Merging personal data is unavailable on this device.',
  ],
  [
    'pairing/merge-source',
    'Only a standalone managing device can merge its personal data.',
  ],
  [
    'pairing/merge-changed',
    'The source account or eligible data changed. Start pairing again.',
  ],
  [
    'pairing/merge-updated',
    'The source data changed. Review the updated selection and approve again.',
  ],
  [
    'pairing/merge-stage',
    'The approved personal data snapshot is unavailable. Start pairing again.',
  ],
  ['pairing/merge-size', 'There is too much data to review in one merge.'],
  ['pairing/merge-permission', 'Only a full device can merge personal data.'],
]);

const GROUP_TEXT =
  'This device already belongs to a group of devices. Leave the group ' +
  'before joining another one.';
const REACH_TEXT =
  'The device that manages the account is not reachable. Open it and ' +
  'try again.';

const errorText = (code) => {
  if (code === 'pairing/multi-device') return GROUP_TEXT;
  if (code === 'pairing/admin-unreachable') return REACH_TEXT;
  return ERRORS.get(code) ?? `Pairing failed (${code})`;
};

const STATUS = new Map([
  ['created', 'Waiting for the other device'],
  ['joined', 'Connecting'],
  ['authenticated', 'Compare the codes'],
  ['confirmed', 'Finishing'],
  ['admitted', 'Finishing'],
  ['synchronizing', 'Finishing'],
  ['ready', 'Done'],
  ['cancelled', 'Cancelled'],
  ['expired', 'Expired'],
  ['failed', 'Failed'],
  ['forwarded', 'Waiting for the managing device'],
]);

const statusText = (status) => STATUS.get(status) ?? status;

const countdown = (until, now = Date.now()) => {
  const seconds = Math.max(0, Math.ceil((until - now) / 1000));
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
};

export { errorText, statusText, countdown };

const STAGING_TEXT = 'The previous account’s data stays on this device.';

const LABELS = [
  ['app', 'app preference', 'app preferences'],
  ['call', 'call preference', 'call preferences'],
  ['contacts', 'contact address', 'contact addresses'],
  ['drafts', 'public-channel draft', 'public-channel drafts'],
  ['notes', 'saved note', 'saved notes'],
  ['follows', 'public thread follow', 'public thread follows'],
];

const mergeSummary = (counts) =>
  LABELS.flatMap(([key, one, many]) => {
    const count = counts?.[key] ?? 0;
    return count > 0 ? [`${count} ${count === 1 ? one : many}`] : [];
  }).join(', ');

const policyLines = (policy, counts) => {
  if (policy === 'replace') {
    return [
      'Replace the active account. The previous data remains inactive.',
      STAGING_TEXT,
    ];
  }
  const items = mergeSummary(counts);
  return [
    items
      ? `Linking merges eligible data: ${items}.`
      : 'Continue the previously approved merge.',
    'Existing data and contact verification stay with the linked account.',
    'Contact addresses are imported as unverified suggestions.',
    'Private conversations, files and keys stay with their source account.',
    STAGING_TEXT,
  ];
};

const KIND_LINES = {
  full: 'This device joins as a full device: it reads and writes everything.',
  storage:
    'This device joins as a storage device: it keeps encrypted copies ' +
    'and can not read them.',
};

const termsLine = (terms) => {
  if (!terms) return 'The device that invites you chooses what it may read.';
  return KIND_LINES[terms.kind] ?? KIND_LINES.full;
};

const impactLines = (view) => [
  `Joining: ${view.userRows?.[0] ?? 'the account of the other device'}`,
  termsLine(view.terms),
  ...policyLines(view.policy, view.merge),
];

export { impactLines };
