const PROVIDER = 'metaice';
const ENTITY = 'turn-revocation';
const SCOPE = 'local:ice';
const LOCAL = { sync: 'local' };
const MAX_WAIT_MS = 24 * 60 * 60 * 1000;
const GUEST = 'xxii:turn:guest:';

const { ipNetwork } = metarhia.metautil;
const { isFailure } = lib.shared;

const report = (error) => console.error(error);

const lifetimeOf = () => config.metaice.credentialTtl * 1000;

// Until the first revocation outlives the credentials it refuses
const waitOf = (revoked) => {
  let first = Infinity;
  for (const time of revoked.values()) first = Math.min(first, time);
  return Math.min(first + lifetimeOf() - Date.now(), MAX_WAIT_MS);
};

({
  HOST: /^(?:[a-z0-9-]+\.)*[a-z0-9-]+$|^\[[0-9a-f:.]+\]$/i,

  // Time by peer: its credentials issued until then are refused
  revoked: new Map(),
  loading: null,
  tail: Promise.resolve(),
  isQueued: false,
  timer: null,
  retry: 60 * 1000,

  isHost(host) {
    const isText = typeof host === 'string' && host.length <= 253;
    return isText && domain.ice.HOST.test(host);
  },

  servers(peer, host) {
    const configured = config.metaice.host;
    const tabHost = domain.ice.isHost(host) ? host : '';
    const name = configured || tabHost;
    if (!name) return config.metaice.external;
    const { port, tlsPort, secret, credentialTtl } = config.metaice;
    const now = domain.ice.issueTime(peer);
    const options = { name, port, tlsPort, secret, peer, credentialTtl, now };
    const list = npm.metaice.iceServers(options);
    return list.concat(config.metaice.external);
  },

  // A credential of the second of a revocation is refused, so the next one
  // is issued after it
  issueTime(peer) {
    const time = domain.ice.revoked.get(peer);
    return time === undefined ? Date.now() : Math.max(Date.now(), time + 1000);
  },

  // The device of a served account, checked against its record: a removed
  // device gets no credential after the revocation
  async deviceOf(client) {
    const found = await domain.auth.current(client);
    if (isFailure(found)) return '';
    const { principal } = found;
    return domain.admission.serves(principal) ? principal.deviceId : '';
  },

  // One name for an IPv4 address or an IPv6 /64, so its guests share one
  // quota. The name does not show the address, and no device id has its form
  guestOf(source) {
    const hmac = node.crypto.createHmac('sha256', config.metaice.secret);
    const digest = hmac.update(`${GUEST}${ipNetwork(source)}`).digest();
    return `guest-${digest.toString('base64url')}`;
  },

  async serversFor(client, host) {
    const device = await domain.ice.deviceOf(client);
    const peer = domain.presence.peerOf(client);
    return domain.ice.servers(peer === device ? peer : '', host);
  },

  // After the storage is open: a TURN thread knows no revocation of an
  // earlier run
  async begin() {
    if (!config.metaice.secret) return;
    await domain.ice.load();
    domain.ice.send();
  },

  end() {
    clearTimeout(domain.ice.timer);
  },

  load() {
    const self = domain.ice;
    self.loading ??= self.read().catch((error) => {
      self.loading = null;
      throw error;
    });
    return self.loading;
  },

  // A mark made while the list loads is not taken back
  async read() {
    const { revoked } = domain.ice;
    const { products } = db.globalstorage;
    for await (const { id, data } of products.scan(ENTITY, SCOPE)) {
      revoked.set(id, Math.max(data.time, revoked.get(id) ?? 0));
    }
  },

  // Two accounts can list one device: it keeps its right while it is
  // signed in as the other one
  isServedElsewhere(device, userId) {
    const { auth, admission } = domain;
    for (const [other, clients] of auth.sessions) {
      if (other === userId) continue;
      for (const client of clients) {
        const { principal } = auth.states.get(client);
        if (principal?.deviceId !== device) continue;
        if (admission.serves(principal)) return true;
      }
    }
    return false;
  },

  endedOf(userId, devices) {
    const { isServedElsewhere } = domain.ice;
    return devices.filter((device) => !isServedElsewhere(device, userId));
  },

  // Called before the right ends too, so a crash in between leaves an entry.
  // The mark comes before any wait: a credential issued from now on is later
  async remember(peers) {
    const self = domain.ice;
    if (!config.metaice.secret || peers.length === 0) return;
    for (const peer of peers) self.revoked.set(peer, self.issueTime(peer));
    await self.load();
    const { products } = db.globalstorage;
    for (const peer of peers) {
      const time = self.revoked.get(peer);
      await products.set(ENTITY, SCOPE, peer, { time }, LOCAL);
    }
  },

  // After the right ended: a failure here does not bring it back
  async revoke(peers) {
    if (!config.metaice.secret || peers.length === 0) return;
    await domain.ice.remember(peers).catch(report);
    domain.ice.send();
  },

  // The provider keeps the last list only, so the lists go one by one. A
  // queued one is read when it starts, so it has the later marks too
  send() {
    const self = domain.ice;
    if (self.isQueued) return self.tail;
    self.isQueued = true;
    const start = () => {
      self.isQueued = false;
      return self.publish();
    };
    self.tail = self.tail.then(start).catch(report);
    return self.tail;
  },

  async publish() {
    const self = domain.ice;
    clearTimeout(self.timer);
    await self.load();
    await self.prune().catch(report);
    const { revoked } = self;
    const args = Array.from(revoked, ([peer, time]) => ({ peer, time }));
    let wait = self.retry;
    try {
      const request = { name: PROVIDER, method: 'revoke', args };
      await application.callProviders(request);
      wait = waitOf(revoked);
    } catch (error) {
      report(error);
    }
    if (revoked.size === 0) return;
    self.timer = setTimeout(self.send, wait);
    self.timer.unref?.();
  },

  // No credential outlives its revocation
  async prune() {
    const { revoked } = domain.ice;
    const over = Date.now() - lifetimeOf();
    for (const [peer, time] of revoked) {
      if (time > over) continue;
      revoked.delete(peer);
      await db.globalstorage.products.drop(ENTITY, SCOPE, peer);
    }
  },
});
