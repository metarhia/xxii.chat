import { coded } from './canonical.js';
import { createRelayUnit } from './relay-unit.js';
import { originAudience } from './auth.js';
import { follow } from './account-cache.js';

const UNIT = 'account';
const PAGE = 256;
const QUIET = new Set(['account/missing']);
const LOST = 'entry/prior';

const createAccountSync = (options) => {
  const { useAccount, client, onChanged = () => {} } = options;
  const { report = () => {}, origin = '' } = options;
  const subscribed = new WeakSet();
  const heads = { changed: () => {} };

  const configure = (api) => {
    if (!subscribed.has(api)) {
      subscribed.add(api);
      api.on('head', () => heads.changed());
    }
    return api;
  };

  const unit = createRelayUnit(UNIT, 'account/offline', configure);

  const apiOf = async () => {
    const server = client();
    if (server === null) throw coded('account/offline');
    return unit(server);
  };

  const run = async (store) => {
    const api = await apiOf();
    const before = store.state()?.head ?? '';
    const { userId } = store;
    const read = (after) => api.read({ userId, after, limit: PAGE });
    try {
      const state = await store.pull(read);
      if (state.head !== before) onChanged(state);
      return state;
    } catch (error) {
      if (QUIET.has(error?.code)) return null;
      throw error;
    }
  };

  const sync = () => useAccount(run);
  heads.changed = () => sync().catch(report);

  const connected = async () => {
    const api = await apiOf();
    const state = await sync();
    if (state === null) return null;
    await api.subscribe({ userId: state.userId });
    return state;
  };

  const append = (events) =>
    useAccount(async (store) => {
      const api = await apiOf();
      const { userId } = store;
      const result = await api
        .append({ userId, events })
        .catch(async (error) => {
          if (error?.code === LOST) await run(store).catch(() => null);
          throw error;
        });
      await run(store);
      return result;
    });

  const send = async (userId, events) => {
    const api = await apiOf();
    return api.append({ userId, events });
  };

  const recoverReader = async (userId, signRead) => {
    const api = await apiOf();
    const found = await api.challenge({ userId, origin });
    const audience = await originAudience(origin);
    if (found.audience !== audience) throw coded('account/audience');
    const { challenge } = found;
    const sig = await signRead({ userId, challenge, audience });
    const read = api['recover-read'];
    return (after) => read({ userId, challenge, sig, after, limit: PAGE });
  };

  const readList = async (userId) => {
    const api = await apiOf();
    const read = (id, after) => api.read({ userId: id, after, limit: PAGE });
    const texts = [];
    const periods = [];
    const onEvent = async ({ period, text }) => {
      texts.push(text);
      periods.push(period);
    };
    const { state } = await follow(read, userId, null, { onEvent });
    return { texts, periods, state };
  };

  return { connected, sync, append, send, recoverReader, readList };
};

export { createAccountSync };
