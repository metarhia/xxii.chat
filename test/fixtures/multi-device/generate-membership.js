'use strict';

const fs = require('node:fs');
const path = require('node:path');
const build = require('./membership-build.js');

const write = (name, data) => {
  const file = path.join(__dirname, name);
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
};

const buildRecovery = async (lib, chain) => {
  const { w, state, events } = chain;
  const { canonical, membership, recovery } = lib;
  const step = await build.recoverStep(lib, w, state);
  const text = await recovery.exportPackage(w.r2.secret);
  const first = await recovery.exportPackage(w.r1.secret);
  const archiveKeys = [
    { scope: 'personal', epoch: 0, key: await build.seedOf(lib, 'ak-1') },
    { scope: 'personal', epoch: 2, key: await build.seedOf(lib, 'ak-2') },
  ];
  const b = w.devices.b;
  const archive = await recovery.createKeyArchive({
    userId: state.userId,
    deviceId: b.deviceId,
    signPrivate: b.keys.signPrivate,
    recoveryEnc: w.r2.keys.enc.publicKey,
    epoch: state.epoch,
    keys: archiveKeys,
  });
  return {
    note: 'Test keys only. Secrets are SHA-256 of the labels.',
    seedLabel: 'xxii-md-v1/test-seed/recovery-secret-<n>',
    packageCurrent: text,
    packageFirst: first,
    secretCurrent: canonical.hex(w.r2.secret),
    recoverBasedOnHead: step.text,
    recoverEventId: step.eventId,
    recoverState: membership.stateSummary(step.state),
    archive,
    archiveKeys: archiveKeys.map((item) => ({
      ...item,
      key: canonical.hex(item.key),
    })),
    eventCount: events.length,
  };
};

const main = async () => {
  const lib = await build.addRecovery(await build.load());
  const chain = await build.chain(lib);
  const { membership } = lib;
  const names = {};
  for (const [name, device] of Object.entries(chain.w.devices)) {
    names[name] = device.deviceId;
  }
  const replay = await membership.replay(chain.w.genesis.text, chain.events);
  write('membership-chain.json', {
    note: 'Test keys only. Built by membership-build.js with fixed seeds.',
    userId: chain.w.genesis.userId,
    genesis: chain.w.genesis.text,
    devices: names,
    events: chain.events,
    eventIds: replay.ids,
    final: membership.stateSummary(chain.state),
  });
  write('recovery.json', await buildRecovery(lib, chain));
};

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
