'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { spawn, spawnSync } = require('node:child_process');

const FILE_MS = 15 * 60 * 1000;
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
  'locale-logic.js',
  'release-logic.js',
  'pairing-relay-logic.js',
  'app-settings-logic.js',
  'settings-sync-logic.js',
  'domain-sync-logic.js',
  'enrollment-merge-logic.js',
  'local-preferences-logic.js',
  'storage-domain-logic.js',
  'storage-schema-logic.js',
  'storage-unsupported-logic.js',
  'studio-store-logic.js',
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
  'chat-threads-logic.js',
  'chat-window-logic.js',
  'chat-history-logic.js',
  'chat-groups-logic.js',
  'chat-entry-logic.js',
  'chat-scope-logic.js',
  'chat-states-logic.js',
  'chat-lists-logic.js',
  'chat-outbox-logic.js',
  'chat-delivery-logic.js',
  'chat-peers-logic.js',
  'node-history-logic.js',
  'contributions-logic.js',
  'contact-identity-logic.js',
  'compositor-logic.js',
  'device-keys-logic.js',
  'devices-view-logic.js',
  'delivery-logic.js',
  'device-settings-logic.js',
  'auth-logic.js',
  'file-retention-logic.js',
  'file-mesh-logic.js',
  'file-rights-logic.js',
  'file-service-logic.js',
  'file-sources-logic.js',
  'file-swarm-logic.js',
  'file-swarm-link-logic.js',
  'file-links-logic.js',
  'file-watch-logic.js',
  'file-shares-logic.js',
  'file-modes-logic.js',
  'file-playback-logic.js',
  'node-blobs-logic.js',
  'file-recordings-logic.js',
  'file-stream-logic.js',
  'file-manifest-logic.js',
  'hidden-logic.js',
  'chat-collections-logic.js',
  'hpke-logic.js',
  'conversation-record-logic.js',
  'contact-invitation-logic.js',
  'contact-nodes-logic.js',
  'direct-renewal-logic.js',
  'protected-storage-logic.js',
  'personal-registry-logic.js',
  'personal-hub-logic.js',
  'personal-merge-logic.js',
  'personal-list-logic.js',
  'personal-files-logic.js',
  'personal-state-logic.js',
  'personal-mesh-logic.js',
  'account-keys-logic.js',
  'account-list-logic.js',
  'account-store-logic.js',
  'account-persistence.js',
  'account-writer-logic.js',
  'list-keys-logic.js',
  'list-entry-logic.js',
  'list-accounts-logic.js',
  'account-cache-logic.js',
  'list-key-chain-logic.js',
  'list-delivery-logic.js',
  'ice.js',
  'identity-logic.js',
  'identity-reset-logic.js',
  'identity-service-logic.js',
  'identity-storage-logic.js',
  'layout.js',
  'markdown.js',
  'media-capture.js',
  'media-policy.js',
  'mesh-rules-logic.js',
  'mirror-logic.js',
  'notifications-logic.js',
  'speech-logic.js',
  'pair-logic.js',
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
  'conflict-recovery-logic.js',
  'conflict-center-logic.js',
  'stale-announcer-logic.js',
  'query-pages-logic.js',
  'rerunner-logic.js',
  'recording-edit-logic.js',
  'recording-export-logic.js',
  'recording-hints.js',
  'recording-logic.js',
  'recording-smart-cut.js',
  'recording-sound-cut.js',
  'recording-sound-fill.js',
  'recording-tempo.js',
  'live-sound-logic.js',
  'recordings-logic.js',
  'recovery-logic.js',
  'relay-logic.js',
  'replies.js',
  'peer-session-logic.js',
  'peer-file-link-logic.js',
  'site-data-logic.js',
  'storage-usage-logic.js',
  'upstream-auth-logic.js',
  'protection-board-logic.js',
  'mesh-notes-logic.js',
  'node-link-logic.js',
  'node-pin-logic.js',
  'link-notes-logic.js',
  'mesh-mirror-logic.js',
  'transport-protection-logic.js',
  'studio-layout.js',
  'video-edit-logic.js',
  'streaming-logic.js',
  'whip-logic.js',
  'session-client-logic.js',
  'worker-session-logic.js',
];

const BROWSER = [
  'browser.js',
  'admission-browser.js',
  'conflict-dialog.js',
  'stale-alert.js',
  'period-clock.js',
  'turn-revocation.js',
  'node-history-node.js',
  'chat-delivery-node.js',
  'two-node-files.js',
  'two-nodes-browser.js',
  'list-delivery-node.js',
  'personal-sync-node.js',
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
  'chat-groups-browser.js',
  'worker-uploads.js',
  'chat-groups-node.js',
  'chat-markdown.js',
  'chat-replies.js',
  'components.js',
  'identity-browser.js',
  'pairing-browser.js',
  'personal-state-browser.js',
  'multi-device-files.js',
  'multi-device-chat.js',
  'personal-devices-browser.js',
  'linked-devices.js',
  'lock-browser.js',
  'worker-return.js',
  'layout-zones.js',
  'menu.js',
  'notifications-settings.js',
  'search.js',
  'settings.js',
  'languages.js',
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
  'recording-aac.js',
  'live-sound.js',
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
];

const liveFile = (name) =>
  name.startsWith('call-') ||
  name === 'browser.js' ||
  name === 'calls.js' ||
  name === 'two-nodes-browser.js' ||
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
  const fallback = name === 'browser' ? 2 : 1;
  const width = Number(process.env.XXII_BROWSER_CONCURRENCY);
  return Number.isSafeInteger(width) && width > 0 ? width : fallback;
};

const stopTree = (pid) => {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(pid), '/t', '/f']);
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
};

const active = new Set();
let interrupted = false;

const interrupt = () => {
  interrupted = true;
  for (const pid of active) stopTree(pid);
};

const runFile = async (file, limit) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xxii-run-'));
  const env = { ...process.env, TMPDIR: dir, XXII_PORT_ROOT: os.tmpdir() };
  delete env.NODE_TEST_CONTEXT;
  const options = { cwd: ROOT, stdio: 'inherit', env, detached: true };
  const args = ['--test', '--test-isolation=none', path.resolve(DIR, file)];
  const child = spawn(process.execPath, args, options);
  const { pid } = child;
  if (pid) active.add(pid);
  let late = false;
  const timer = setTimeout(() => {
    late = true;
    console.error(`test/${path.basename(file)} timed out after ${limit} ms`);
    stopTree(pid);
  }, limit);
  try {
    const [code] = await once(child, 'exit');
    if (code === 0 && !late) return 0;
    if (!late) console.error(`test/${path.basename(file)} failed`);
    return 1;
  } finally {
    clearTimeout(timer);
    active.delete(pid);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
};

const runList = async (list, count, limit = FILE_MS) => {
  const queue = list.values();
  let status = 0;
  const worker = async () => {
    for (const file of queue) {
      try {
        if (interrupted) return;
        if (await runFile(file, limit)) status = 1;
      } catch (error) {
        console.error(file, error);
        status = 1;
      }
    }
  };
  const length = Math.min(count, list.length);
  await Promise.all(Array.from({ length }, worker));
  if (interrupted) return 1;
  return status;
};

const runCategory = async (name) => {
  if (name === 'backend') {
    const args = [path.join(DIR, 'harness.js'), '--app-tests'];
    const options = { cwd: ROOT, stdio: 'inherit' };
    return spawnSync(process.execPath, args, options).status ?? 1;
  }
  const list = shardOf(grouped[name] ?? []);
  if (name !== 'browser') return runList(list, concurrency(name));
  const live = list.filter(liveFile);
  const plain = list.filter((file) => !liveFile(file));
  const plainStatus = await runList(plain, concurrency(name));
  const liveStatus = await runList(live, 1);
  return plainStatus || liveStatus;
};

const main = async (category) => {
  const all = ['smoke', 'unit', 'backend', 'browser', 'media'];
  if (category !== 'all' && !all.includes(category)) {
    console.error(`Usage: node test/run.js ${all.join('|')}|all`);
    process.exitCode = 1;
    return;
  }
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  for (const name of category === 'all' ? all : [category]) {
    process.exitCode = await runCategory(name);
    if (process.exitCode !== 0) break;
  }
};

if (require.main === module) main(process.argv[2]);

module.exports = { runList };
