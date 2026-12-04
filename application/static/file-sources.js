const MESH_COST = 10;
const SERVER_COST = 20;
const INVENTORY_BATCH = 256;
const INVENTORY_LIMIT = 4096;

const remoteSource = (options) => {
  const { id, kind, cost, have, get, authorized = true } = options;
  const known = new Map();

  const refresh = async (ids, isForced = false) => {
    const wanted = isForced ? ids : ids.filter((blob) => !known.get(blob));
    for (let at = 0; at < wanted.length; at += INVENTORY_BATCH) {
      const batch = wanted.slice(at, at + INVENTORY_BATCH);
      const present = new Set(await have(batch));
      for (const blob of batch) {
        known.delete(blob);
        known.set(blob, present.has(blob));
      }
      while (known.size > INVENTORY_LIMIT) {
        known.delete(known.keys().next().value);
      }
    }
  };

  const forget = (blob) => known.delete(blob);

  return {
    id,
    kind,
    cost,
    authorized,
    has: (blob) => known.get(blob),
    get,
    refresh,
    forget,
  };
};

const serverSource = ({ remote, scope }) =>
  remoteSource({
    id: 'server',
    kind: 'server',
    cost: SERVER_COST,
    have: (ids) => remote.have(scope, ids),
    get: (blob, signal) => remote.get(scope, blob, signal),
  });

const meshSource = ({ peer, device, scope, authorized = true }) =>
  remoteSource({
    id: `mesh:${device}`,
    kind: 'mesh',
    cost: MESH_COST,
    authorized,
    have: (ids) => peer.have(device, scope, ids),
    get: (blob, signal) => peer.get(device, scope, blob, signal),
  });

export { MESH_COST, SERVER_COST, INVENTORY_BATCH };
export { remoteSource, serverSource, meshSource };
