'use strict';

const fs = require('node:fs');
const path = require('node:path');
const kit = require('./revocation-kit.js');

const seedOf = async (lib, label) =>
  lib.canonical.hex(await kit.seedOf(lib, label));

const build = async () => {
  const lib = await kit.load();
  const ctx = await kit.world(lib);
  const { alice } = ctx;
  const log = lib.log.createLog();
  const store = alice.store;
  const known = await kit.seal(ctx, 'b', 'n1', 'first');
  const second = await kit.seal(ctx, 'b', 'n2', 'second');
  const own = await kit.seal(ctx, 'a', 'n3', 'admin');
  const replica = kit.newReplica(lib);
  const options = {
    log,
    context: kit.contextOf(ctx, 'a', store),
    apply: kit.applyTo(replica),
  };
  for (const op of [known, second, own]) {
    await lib.log.ingest({ ...options, text: op.text });
  }
  const covered = kit.entriesOf(log, known.header.deviceId);
  const issued = await kit.checkpointAt(ctx, covered);
  await alice.revoke('b');
  const stale = await alice.store.historyTo((await alice.store.status()).head);
  const current = await alice.state();
  const state = { ...current, epoch: 0 };
  const late = await kit.seal(ctx, 'b', 'n4', 'late', { state });
  const proofs = [known, second].map((op) => {
    const { deviceId } = alice.devices.b;
    const proof = issued.set.prove(deviceId, op.opId, op.digest);
    return { deviceId, opId: op.opId, digest: op.digest, ...proof };
  });
  return {
    note: 'Test keys only. Seeds are SHA-256 of xxii-md-v1/test-seed/<label>.',
    userId: alice.userId,
    genesis: alice.genesis.text,
    events: stale,
    scope: ctx.scope,
    devices: {
      a: alice.devices.a.deviceId,
      b: alice.devices.b.deviceId,
      c: alice.devices.c.deviceId,
    },
    contentKey: await seedOf(lib, 'rev-content-key'),
    keyId: await kit.idOf(lib, 'rev-key-id'),
    checkpoint: {
      eventId: issued.event.eventId,
      text: issued.event.text,
      scope: issued.set.scope,
      epoch: issued.set.epoch,
      count: issued.set.count,
      root: issued.set.root,
      entries: issued.set.entries,
    },
    operations: {
      known: known.text,
      second: second.text,
      own: own.text,
      late: late.text,
    },
    proofs,
  };
};

const write = async () => {
  const file = path.join(__dirname, 'checkpoint.json');
  const data = await build();
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
};

if (require.main === module) write();

module.exports = { build };
