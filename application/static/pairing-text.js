import { t } from './locale.js';

const ERRORS = new Map([
  ['pairing/sas', 'error.pairing.sas'],
  ['pairing/expired', 'error.pairing.expired'],
  ['pairing/cancelled', 'error.pairing.cancelled'],
  ['pairing/offline', 'error.pairing.offline'],
  ['auth/required', 'error.pairing.authRequired'],
  ['pairing/unavailable', 'error.pairing.unavailable'],
  ['pairing/timeout', 'error.pairing.timeout'],
  ['pairing/limit', 'error.pairing.limit'],
  ['pairing/busy', 'error.pairing.busy'],
  ['pairing/stale-head', 'error.pairing.staleHead'],
  ['entry/prior', 'error.pairing.entryPrior'],
  ['account/known-device', 'error.account.knownDevice'],
  ['pairing/writer', 'error.pairing.writer'],
  ['pairing/reader', 'error.pairing.reader'],
  ['pairing/kind', 'error.pairing.kind'],
  ['pairing/descriptor', 'error.pairing.descriptor'],
  ['pairing/not-admin', 'error.pairing.notAdmin'],
  ['pairing/same-user', 'error.pairing.sameUser'],
  ['invite/other', 'error.pairing.inviteOther'],
  ['invite/origin', 'error.pairing.inviteOrigin'],
  ['invite/expired', 'error.pairing.inviteExpired'],
  ['invite/format', 'error.pairing.inviteFormat'],
  ['invite/code', 'error.pairing.inviteCode'],
  ['enroll/not-member', 'error.pairing.enrollNotMember'],
  ['enroll/descriptor', 'error.pairing.enrollDescriptor'],
  ['enroll/destination', 'error.pairing.enrollDestination'],
  ['pairing/merge-unavailable', 'error.pairing.mergeUnavailable'],
  ['pairing/merge-source', 'error.pairing.mergeSource'],
  ['pairing/merge-changed', 'error.pairing.mergeChanged'],
  ['pairing/merge-updated', 'error.pairing.mergeUpdated'],
  ['pairing/merge-stage', 'error.pairing.mergeStage'],
  ['pairing/merge-size', 'error.pairing.mergeSize'],
  ['pairing/merge-permission', 'error.pairing.mergePermission'],
]);

const errorText = (code) => {
  if (code === 'pairing/multi-device') {
    return t('error.pairing.multiDevice');
  }
  if (code === 'pairing/admin-unreachable') {
    return t('error.pairing.adminUnreachable');
  }
  const key = ERRORS.get(code);
  if (key) return t(key);
  return t('error.pairing.failed', { code });
};

const STATUS = new Map([
  ['created', 'pairing.status.created'],
  ['joined', 'pairing.status.joined'],
  ['authenticated', 'pairing.status.authenticated'],
  ['confirmed', 'pairing.status.confirmed'],
  ['admitted', 'pairing.status.admitted'],
  ['synchronizing', 'pairing.status.synchronizing'],
  ['ready', 'pairing.status.ready'],
  ['cancelled', 'pairing.status.cancelled'],
  ['expired', 'pairing.status.expired'],
  ['failed', 'pairing.status.failed'],
  ['forwarded', 'pairing.status.forwarded'],
]);

const statusText = (status) => {
  const key = STATUS.get(status);
  return key ? t(key) : status;
};

const countdown = (until, now = Date.now()) => {
  const seconds = Math.max(0, Math.ceil((until - now) / 1000));
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
};

export { errorText, statusText, countdown };

const LABELS = [
  ['app', 'pairing.merge.app'],
  ['call', 'pairing.merge.call'],
  ['contacts', 'pairing.merge.contacts'],
  ['drafts', 'pairing.merge.drafts'],
  ['notes', 'pairing.merge.notes'],
  ['follows', 'pairing.merge.follows'],
];

const mergeSummary = (counts) =>
  LABELS.flatMap(([key, text]) => {
    const count = counts?.[key] ?? 0;
    return count > 0 ? [t(text, { count })] : [];
  }).join(', ');

const policyLines = (policy, counts) => {
  if (policy === 'replace') {
    return [t('pairing.policy.replace'), t('pairing.policy.staging')];
  }
  const items = mergeSummary(counts);
  return [
    items ? t('pairing.merge.linking', { items }) : t('pairing.merge.continue'),
    t('pairing.merge.keep'),
    t('pairing.merge.unverified'),
    t('pairing.merge.private'),
    t('pairing.policy.staging'),
  ];
};

const KIND_LINES = {
  full: 'pairing.kind.line.full',
  storage: 'pairing.kind.line.storage',
};

const termsLine = (terms) => {
  if (!terms) return t('pairing.kind.line.choose');
  return t(KIND_LINES[terms.kind] ?? KIND_LINES.full);
};

const impactLines = (view) => [
  t('pairing.impact.joining', {
    account: view.userRows?.[0] ?? t('pairing.impact.unknownAccount'),
  }),
  termsLine(view.terms),
  ...policyLines(view.policy, view.merge),
];

export { impactLines };
