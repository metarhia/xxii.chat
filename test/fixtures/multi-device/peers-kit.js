'use strict';

const build = require('./personal-build.js');
const fakes = require('./op-store.js');

const INTERACTIVE = [
  'read-direct',
  'read-personal',
  'receive-call',
  'relay',
  'send-message',
  'store-ciphertext',
  'write-personal',
];

const createHub = () => {
  const hub = {
    links: new Set(),
    byId: new Map(),
    flying: 0,
    frames: [],
    tamper: null,
    denied: [],
  };
  const key = (x, y) => [x, y].sort().join('|');
  hub.linked = (x, y) => hub.links.has(key(x, y));
  hub.up = (x, y) => hub.links.add(key(x, y));
  hub.down = (x, y) => hub.links.delete(key(x, y));
  hub.sendOf = (device) => async (to, text) => {
    const from = device.entry.deviceId;
    if (!hub.linked(from, to)) return false;
    const target = hub.byId.get(to);
    let body = text;
    if (hub.tamper) body = hub.tamper(from, to, body);
    hub.frames.push({ from, to, text: body });
    hub.flying++;
    setImmediate(() => {
      target.running
        .frame(from, body)
        .catch(() => {})
        .finally(() => hub.flying--);
    });
    return true;
  };
  return hub;
};

const quiet = async (hub) => {
  let calm = 0;
  while (calm < 5) {
    await new Promise((resolve) => setImmediate(resolve));
    calm = hub.flying === 0 ? calm + 1 : 0;
  }
};

const same = async (hub, check) => {
  for (let i = 0; i < 400; i++) {
    await quiet(hub);
    if (await check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  return false;
};

const setup = async (labels = ['a', 'b', 'c'], more = {}) => {
  const lib = await build.load();
  const alice = await build.createUser(lib, 'peers');
  for (const label of labels.slice(1)) {
    await alice.admit(label, INTERACTIVE);
  }
  const hub = createHub();
  const devices = {};
  for (const label of labels) {
    const device = await build.createDevice(lib, alice, label);
    device.timers = fakes.createTimers();
    hub.byId.set(device.entry.deviceId, device);
    devices[label] = device;
  }
  const ctx = { lib, alice, hub, ...devices, devices, labels };
  ctx.boot = async (label, extra = {}) => {
    const device = devices[label];
    device.running = device.service({
      sendPeer: hub.sendOf(device),
      onDenied: (id) => hub.denied.push([label, id]),
      timers: device.timers,
      now: () => device.timers.clock.now,
      ...more,
      ...extra,
    });
    await device.running.start();
    await fakes.settle();
    return device.running;
  };
  return ctx;
};

const idOf = (ctx, label) => ctx.devices[label].entry.deviceId;

const refresh = async (ctx) => {
  for (const label of ctx.labels) {
    const device = ctx.devices[label];
    if (!device.running) continue;
    const mine = idOf(ctx, label);
    const list = [];
    for (const other of ctx.labels) {
      const id = idOf(ctx, other);
      if (id !== mine && ctx.hub.linked(mine, id)) list.push(id);
    }
    await device.running.devices(list);
  }
  await quiet(ctx.hub);
};

const link = async (ctx, x, y) => {
  ctx.hub.up(idOf(ctx, x), idOf(ctx, y));
  await refresh(ctx);
};

const unlink = async (ctx, x, y) => {
  ctx.hub.down(idOf(ctx, x), idOf(ctx, y));
  await refresh(ctx);
};

const write = (device, target, text) =>
  device.running.api.mutate({ entity: 'note', target, fields: { text } });

const viewOf = async (device) => {
  const { items } = await device.running.api.query({ entity: 'note' });
  return JSON.stringify(items.sort((x, y) => (x.id < y.id ? -1 : 1)));
};

const sources = (device) => device.running.active().peers.state();

const count = async (device) => JSON.parse(await viewOf(device)).length;

const agree = (ctx, labels, size) => async () => {
  const views = [];
  for (const label of labels) views.push(await viewOf(ctx.devices[label]));
  const isSame = views.every((view) => view === views[0]);
  return isSame && JSON.parse(views[0]).length === size;
};

module.exports = {
  INTERACTIVE,
  createHub,
  quiet,
  same,
  setup,
  idOf,
  refresh,
  link,
  unlink,
  write,
  viewOf,
  sources,
  count,
  agree,
};
