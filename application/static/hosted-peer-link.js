import { waitForBinary } from './binary-io.js';

const INTERVAL = 15_000;
const MAX_PAGES = 4;
const MAX_RECORDS = 32;

const validPage = (page) =>
  typeof page?.cursor === 'string' &&
  page.cursor.length > 0 &&
  page.cursor.length <= 128 &&
  Array.isArray(page.records) &&
  page.records.length <= MAX_RECORDS &&
  typeof page.more === 'boolean';

const createHostedPeerLink = ({ principal, browser, report }) => {
  let client = null;
  let timer = null;
  let running = false;
  let inbound = null;
  let outbound = null;
  let epoch = 0;
  let lifetime = new AbortController();

  const reset = () => {
    epoch++;
    lifetime.abort();
    lifetime = new AbortController();
    inbound = null;
    outbound = null;
  };

  const guard = () => {
    const remote = principal();
    const generation = epoch;
    if (!remote || typeof remote.sessionId !== 'string') return null;
    const { deviceId: device, userId, sessionId: session } = remote;
    const check = () => {
      if (generation !== epoch || principal() !== remote) {
        throw new Error('Hosted peer authentication changed');
      }
    };
    return {
      check,
      fields: { device, userId, session },
      signal: lifetime.signal,
    };
  };

  const store = async (check) => {
    const connection = browser();
    if (!connection?.active) return null;
    if (!connection.api.hostedpeerstore?.pull) {
      await connection.load('hostedpeerstore');
    }
    check();
    return browser() === connection ? connection.api.hostedpeerstore : null;
  };

  const serve = (host) => {
    const invoke = async (method, args) => {
      const authorized = guard();
      if (!authorized) return null;
      const { check, fields } = authorized;
      const local = await store(check);
      if (!local) return null;
      const value = await local[method]({ ...args, ...fields });
      check();
      return value;
    };
    host.register('hostedpeer', {
      pull: (args) => invoke('pull', { cursor: args?.cursor }),
      push: (args) => invoke('push', { records: args?.records }),
    });
  };

  const file = async ({ id: attachment, checksum, size }, requested) => {
    const authorized = guard();
    if (!authorized) return false;
    const { fields, check, signal: active } = authorized;
    const signal = requested ? AbortSignal.any([active, requested]) : active;
    const local = await store(check);
    if (!local) return false;
    signal.throwIfAborted();
    const request = crypto.randomUUID();
    const args = { ...fields, attachment, checksum, size, request };
    const cancel = () => local.cancelTransfer({ request }).catch(report);
    signal.addEventListener('abort', cancel, { once: true });
    try {
      const available = await waitForBinary(signal, local.fetchTransfer(args));
      check();
      return available;
    } finally {
      signal.removeEventListener('abort', cancel);
    }
  };

  const sync = async (link, authorized) => {
    const { check, fields } = authorized;
    const local = await store(check);
    const remote = link.api.hostedpeer;
    if (!local || !remote?.pull) return;
    for (let index = 0; index < MAX_PAGES; index++) {
      const page = await remote.pull({ cursor: inbound });
      check();
      if (page === null) break;
      if (!validPage(page)) throw new Error('Invalid hosted peer page');
      if (page.records.length > 0) {
        const saved = await local.push({ ...fields, records: page.records });
        check();
        if (saved !== true) break;
      }
      inbound = page.cursor;
      if (!page.more) break;
    }
    for (let index = 0; index < MAX_PAGES; index++) {
      const page = await local.pull({ ...fields, cursor: outbound });
      check();
      if (page === null) return;
      if (!validPage(page)) throw new Error('Invalid hosted peer page');
      if (page.records.length > 0) {
        const saved = await remote.push({ records: page.records });
        check();
        if (saved !== true) return;
      }
      outbound = page.cursor;
      if (!page.more) return;
    }
  };

  const kick = () => {
    const authorized = guard();
    if (running || !authorized || !client?.active) return;
    const generation = epoch;
    running = true;
    sync(client, authorized)
      .catch((error) => {
        if (generation === epoch) report(error);
      })
      .finally(() => {
        running = false;
      });
  };

  const join = (link) => {
    client = link;
    reset();
    clearInterval(timer);
    timer = setInterval(kick, INTERVAL);
  };

  const close = () => {
    reset();
    client = null;
    clearInterval(timer);
    timer = null;
  };

  return { serve, join, kick, reset, close, file };
};

export { createHostedPeerLink };
