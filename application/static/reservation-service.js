import { productId } from './storage-schema.js';

const SCOPE = /^hosted:(chat|feed):[a-z0-9-]{1,64}$/;
const ENTITIES = new Set(['message', 'post', 'chat', 'feed']);
const MAX_HELD = 16;
const MAX_TOTAL = 64;
const MAX_ID = 128;

const createReservationService = (options) => {
  const { storage, proxy, account, report } = options;
  const held = new Map();
  const owners = new Map();

  const view = (registrations, device) =>
    registrations
      .filter(({ origin, replica }) => origin !== 'local' && replica !== device)
      .map(({ session, replica, started, expires, reserve }) => ({
        session,
        replica,
        started,
        expires,
        reserve,
      }));

  const clientOf = (context) => {
    const client = context?.client;
    if (!client || typeof client.on !== 'function') {
      throw new TypeError('Reservations need a connection');
    }
    return client;
  };

  const entryOf = (token, client) => {
    const entry = held.get(token);
    if (!entry || entry.client !== client) {
      throw new TypeError('Unknown reservation');
    }
    return entry;
  };

  const forget = (token) => {
    const entry = held.get(token);
    if (!entry) return null;
    held.delete(token);
    const owner = owners.get(entry.client);
    owner?.tokens.delete(token);
    if (owner?.tokens.size === 0) {
      owners.delete(entry.client);
      entry.client.off?.('close', owner.gone);
    }
    return entry;
  };

  const adopt = (client, token) => {
    let owner = owners.get(client);
    if (!owner) {
      const gone = () => {
        const tokens = owner ? Array.from(owner.tokens) : [];
        for (const found of tokens) {
          forget(found)?.session.release().catch(report);
        }
      };
      owner = { tokens: new Set(), gone };
      owners.set(client, owner);
      client.on('close', gone);
    }
    owner.tokens.add(token);
  };

  const hold = async (input, context) => {
    const client = clientOf(context);
    const { entity, scope, id } = input ?? {};
    const isId = typeof id === 'string' && id !== '' && id.length <= MAX_ID;
    const isTarget = ENTITIES.has(entity) && SCOPE.test(scope) && isId;
    if (!isTarget) throw new TypeError('Invalid reservation target');
    const mine = owners.get(client)?.tokens.size ?? 0;
    if (mine >= MAX_HELD || held.size >= MAX_TOTAL) {
      throw new Error('Too many reservations');
    }
    const owner = await account();
    const recordId = productId(entity, scope, id);
    const session = await storage.edit(recordId, {
      reserve: true,
      entity,
      scope,
    });
    const token = crypto.randomUUID();
    const device = owner?.deviceId ?? null;
    held.set(token, { session, recordId, device, client });
    adopt(client, token);
    return { token, others: view(session.others, device) };
  };

  const others = async ({ token }, context) => {
    const { session, device } = entryOf(token, clientOf(context));
    return view(session.others, device);
  };

  const renew = async ({ token }, context) => {
    const { session } = entryOf(token, clientOf(context));
    return session.renew();
  };

  const release = async ({ token }, context) => {
    const client = clientOf(context);
    if (held.get(token)?.client !== client) return false;
    return forget(token).session.release();
  };

  const onEditing = ({ id, registrations }) => {
    for (const [token, entry] of held) {
      if (entry.recordId !== id) continue;
      const detail = { token, others: view(registrations, entry.device) };
      proxy.broadcast('reservations/changed', detail);
    }
  };

  storage.on('editing', onEditing);
  proxy.register('reservations', { hold, others, renew, release });

  const close = async () => {
    storage.off('editing', onEditing);
    const tokens = Array.from(held.keys());
    const sessions = tokens.map((token) => forget(token).session);
    await Promise.all(
      sessions.map((session) => session.release().catch(report)),
    );
  };

  return { close };
};

export { createReservationService };
