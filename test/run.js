'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const DIR = __dirname;
const HELPERS = new Set([
  'harness.js',
  'run.js',
  'fakes.js',
  'recording-edit-fixture.js',
]);
const files = fs
  .readdirSync(DIR)
  .filter((name) => name.endsWith('.js') && !HELPERS.has(name))
  .sort();

const UNIT = [
  'activity-logic.js',
  'pairing-relay-logic.js',
  'app-settings-logic.js',
  'settings-sync-logic.js',
  'domain-sync-logic.js',
  'enrollment-merge-logic.js',
  'local-preferences-logic.js',
  'storage-domain-logic.js',
  'storage-schema-logic.js',
  'blobs-list-logic.js',
  'storage-unsupported-logic.js',
  'hosted-peer-logic.js',
  'studio-store-logic.js',
  'storage-service-logic.js',
  'call-hands-logic.js',
  'call-keys-logic.js',
  'call-layout.js',
  'call-notifications.js',
  'call-session.js',
  'call-settings.js',
  'call-speaker.js',
  'call-stats.js',
  'call-volume.js',
  'canonical-logic.js',
  'capture-logic.js',
  'chat-records.js',
  'authorship-logic.js',
  'contributions-logic.js',
  'contact-identity-logic.js',
  'compositor-logic.js',
  'device-keys-logic.js',
  'devices-view-logic.js',
  'device-settings-logic.js',
  'device-quarantine-logic.js',
  'device-revocation-logic.js',
  'revocation-wiring-logic.js',
  'anchors-wiring-logic.js',
  'auth-logic.js',
  'file-retention-logic.js',
  'file-operation-logic.js',
  'file-mesh-logic.js',
  'file-blobs-logic.js',
  'file-service-logic.js',
  'file-modes-logic.js',
  'file-retain-logic.js',
  'file-playback-logic.js',
  'file-relay-logic.js',
  'file-recordings-logic.js',
  'file-transfer-logic.js',
  'file-stream-logic.js',
  'file-manifest-logic.js',
  'hidden-logic.js',
  'chat-collections-logic.js',
  'hpke-logic.js',
  'direct-keys-logic.js',
  'conversation-record-logic.js',
  'direct-service-logic.js',
  'direct-receipts-logic.js',
  'direct-block-logic.js',
  'direct-chat-logic.js',
  'outbox-logic.js',
  'protected-log-logic.js',
  'protected-storage-logic.js',
  'personal-service-logic.js',
  'personal-keys-logic.js',
  'personal-sync-logic.js',
  'personal-registry-logic.js',
  'personal-hub-logic.js',
  'personal-merge-logic.js',
  'personal-state-logic.js',
  'membership-anchor-logic.js',
  'membership-sync-logic.js',
  'personal-peers-logic.js',
  'personal-mesh-logic.js',
  'personal-snapshot-logic.js',
  'personal-gaps-logic.js',
  'protected-journal-logic.js',
  'protected-operation-logic.js',
  'keyring-logic.js',
  'ice.js',
  'identity-logic.js',
  'identity-reset-logic.js',
  'identity-service-logic.js',
  'identity-storage-logic.js',
  'layout.js',
  'markdown.js',
  'media-capture.js',
  'media-policy.js',
  'membership-logic.js',
  'membership-persistence.js',
  'membership-store.js',
  'membership-transfer.js',
  'mesh-rules-logic.js',
  'mirror-logic.js',
  'notifications-logic.js',
  'pair-logic.js',
  'operation-auth-logic.js',
  'pairing-invitation-logic.js',
  'pairing-link-logic.js',
  'pairing-logic.js',
  'pairing-security.js',
  'pairing-service-logic.js',
  'pairing-text-logic.js',
  'preview-cache.js',
  'qr-logic.js',
  'recorder.js',
  'storage-owner-logic.js',
  'storage-retention-logic.js',
  'stale-notice-logic.js',
  'conflict-service-logic.js',
  'reservation-service-logic.js',
  'conflict-recovery-logic.js',
  'conflict-center-logic.js',
  'stale-announcer-logic.js',
  'query-pages-logic.js',
  'recording-edit-logic.js',
  'recording-export-logic.js',
  'recording-hints.js',
  'recording-logic.js',
  'recording-smart-cut.js',
  'recordings-logic.js',
  'recovery-logic.js',
  'relay-logic.js',
  'replies.js',
  'peer-session-logic.js',
  'site-data-logic.js',
  'storage-usage-logic.js',
  'upstream-auth-logic.js',
  'protection-board-logic.js',
  'mesh-notes-logic.js',
  'node-link-logic.js',
  'known-signaling-logic.js',
  'node-pin-logic.js',
  'link-notes-logic.js',
  'mesh-mirror-logic.js',
  'transport-protection-logic.js',
  'studio-layout.js',
  'video-edit-logic.js',
  'video-transfer-logic.js',
  'video-swarm-logic.js',
  'whip-logic.js',
  'session-client-logic.js',
  'worker-session-logic.js',
];

const BROWSER = [
  'browser.js',
  'conflict-dialog.js',
  'reservation-indicator.js',
  'stale-alert.js',
  'hosted-selection.js',
  'node-session.js',
  'node-pin.js',
  'node-switch.js',
  'contract-rpc.js',
  'recovery-transport.js',
  'mesh-auth.js',
  'mesh-protection.js',
  'mesh-follower.js',
  'call-controls.js',
  'call-host.js',
  'call-keys.js',
  'call-layouts.js',
  'call-link.js',
  'call-phone.js',
  'call-relay.js',
  'call-ring.js',
  'call-scenarios.js',
  'call-tiles.js',
  'call-turn.js',
  'calls.js',
  'chat-actions.js',
  'chat-markdown.js',
  'chat-replies.js',
  'components.js',
  'identity-browser.js',
  'pairing-browser.js',
  'personal-browser.js',
  'personal-state-browser.js',
  'multi-device-files.js',
  'multi-device-chat.js',
  'personal-devices-browser.js',
  'linked-devices.js',
  'lock-browser.js',
  'layout-zones.js',
  'menu.js',
  'notifications-settings.js',
  'search.js',
  'settings.js',
  'site-data.js',
  'protection-notice.js',
  'sidebar-actions.js',
];

const MEDIA = [
  'call-bandwidth.js',
  'call-media.js',
  'call-mirror.js',
  'capture.js',
  'chat-video-collections.js',
  'compositor-hidden.js',
  'compositor.js',
  'mirror.js',
  'mixer.js',
  'recording-edit-render.js',
  'recording-edit-codec.js',
  'recording-remux.js',
  'recording-editor.js',
  'recording-export.js',
  'recording-hidden.js',
  'recording-links.js',
  'recording-repair.js',
  'recording-route.js',
  'recording.js',
  'recordings-library.js',
  'recordings-screen.js',
  'stream.js',
  'studio-stage.js',
  'studio.js',
  'video-editor.js',
  'video-swarm.js',
];

const liveFile = (name) =>
  name.startsWith('call-') ||
  name === 'browser.js' ||
  name === 'calls.js' ||
  name === 'sidebar-actions.js';

const grouped = {
  unit: UNIT,
  smoke: ['startup.js'],
  browser: BROWSER,
  media: MEDIA,
};

const checkSuites = () => {
  const listed = [
    ...grouped.unit,
    ...grouped.smoke,
    ...grouped.browser,
    ...grouped.media,
  ];
  const seen = new Set();
  for (const name of listed) {
    if (seen.has(name)) throw new Error(`Duplicate test ${name}`);
    seen.add(name);
  }
  const extra = files.filter((name) => !seen.has(name));
  const absent = [...seen].filter((name) => !files.includes(name));
  if (extra.length === 0 && absent.length === 0) return;
  const unassigned = `Unassigned: ${extra.join(', ')}`;
  const missing = `missing: ${absent.join(', ')}`;
  throw new Error(`${unassigned}; ${missing}`);
};

checkSuites();

const argument = (flag) => {
  const index = process.argv.indexOf(flag);
  if (index === -1) return '';
  return process.argv[index + 1] ?? '';
};

const shardOf = (list) => {
  const spec = argument('--shard');
  if (!spec) return list;
  const [index, count] = spec.split('/').map(Number);
  if (!index || !count) throw new Error(`Invalid shard ${spec}`);
  return list.filter((_, place) => place % count === index - 1);
};

const concurrency = (name) => {
  if (name === 'unit') return Math.max(1, os.availableParallelism() - 1);
  const chosen = Number(process.env.XXII_BROWSER_CONCURRENCY || 1);
  return Math.max(1, chosen);
};

const runNode = (args, env) => {
  const options = { cwd: ROOT, stdio: 'inherit' };
  if (env) options.env = env;
  const result = spawnSync(process.execPath, args, options);
  return result.status === null ? 1 : result.status;
};

const runList = (list, count) => {
  if (list.length === 0) return 0;
  const paths = list.map((file) => path.join('test', file));
  const flag = `--test-concurrency=${count}`;
  return runNode(['--test', flag, ...paths], null);
};

const runCategory = (name) => {
  if (name === 'backend') {
    return runNode([path.join(DIR, 'harness.js'), '--app-tests']);
  }
  const list = shardOf(grouped[name] ?? []);
  if (name !== 'browser') return runList(list, concurrency(name));
  const live = list.filter(liveFile);
  const plain = list.filter((file) => !liveFile(file));
  const width = Math.max(1, Number(process.env.XXII_BROWSER_CONCURRENCY || 2));
  const plainStatus = runList(plain, width);
  const liveStatus = runList(live, 1);
  return plainStatus || liveStatus;
};

const category = process.argv[2];
const order =
  category === 'all'
    ? ['smoke', 'unit', 'backend', 'browser', 'media']
    : [category];

const known = Boolean(grouped[category]) || category === 'backend';
const usage = 'Usage: node test/run.js unit|backend|smoke|browser|media|all\n';
if (!category || (category !== 'all' && !known)) {
  process.stderr.write(usage);
  process.exitCode = 1;
} else {
  let status = 0;
  for (const name of order) {
    status = runCategory(name);
    if (status !== 0) break;
  }
  process.exitCode = status;
}
