'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');

const facts = createRequire(__filename)('metacom/lib/protection.js');

const STATIC = '../application/static/';
const BYTES = Array.from({ length: 32 }, (_, i) =>
  i.toString(16).padStart(2, '0'),
);
const LOCAL = `sha-256 ${BYTES.join(':').toUpperCase()}`;
const REMOTE = `sha-256 ${BYTES.slice().reverse().join(':').toUpperCase()}`;
const PEER = {
  fingerprint: 'sha-256:ab',
  algorithm: 'Ed25519',
  verified: true,
};

const MODULE = `${STATIC}transport-protection.js`;

const load = () => import(MODULE);
const bare = (text) => `${text ?? ''}`.replace(/[\u2068\u2069]/g, '');

const server = (url, link = 'websocket') => {
  const hops = [facts.serviceWorkerHop(), facts.urlHop(link, url, true)];
  return facts.describeProtection(hops);
};

const sealed = (url, sealing) => {
  const hop = facts.urlHop('websocket', url, true);
  const peer = { ...PEER };
  const endpoint = { state: 'established', role: 'initiator', sealing, peer };
  return facts.describeProtection([hop], endpoint);
};

const channel = (route, session = null) => {
  const fingerprints = { local: LOCAL, remote: REMOTE };
  const hop = facts.webrtcHop('peer-1', { fingerprints, route });
  if (!session) return facts.describeProtection([hop]);
  const endpoint = {
    state: 'established',
    role: 'initiator',
    sealing: 'selected',
    binding: 'dtls',
    peer: { ...PEER },
    ...session,
  };
  const binding = facts.linkBinding([hop], 'initiator');
  return facts.describeProtection([hop], endpoint, binding);
};

const failed = (code, hops) => {
  const endpoint = { state: 'failed', code, role: 'initiator' };
  return facts.describeProtection(hops, endpoint);
};

test('a node over TLS is never called trusted', async () => {
  const { describeTransport } = await load();
  const node = { kind: 'node' };
  const description = describeTransport(server('wss://example.com'), node);
  assert.equal(
    bare(description.label),
    'Server example.com, identity not verified',
  );
  assert.equal(description.level, 'basic');
  assert.equal(bare(description.warning), '');
  assert.doesNotMatch(JSON.stringify(description), /trusted/i);
  assert.doesNotMatch(description.detail, /end-to-end/i);
});

test('a node with an accepted key is not trusted yet', async () => {
  const { describeTransport } = await load();
  const protection = sealed('wss://example.com', 'selected');
  const description = describeTransport(protection, { kind: 'node' });
  assert.equal(
    bare(description.label),
    'Server example.com, identity not verified',
  );
  assert.doesNotMatch(JSON.stringify(description), /trusted/i);
});

test('ordinary traffic on TLS is not end-to-end protected', async () => {
  const { describeTransport } = await load();
  const protection = server('wss://example.com:8443');
  const description = describeTransport(protection, { kind: 'ordinary' });
  assert.equal(
    bare(description.label),
    'Connection to example.com:8443, encrypted in transit only',
  );
  assert.equal(description.level, 'basic');
  assert.doesNotMatch(JSON.stringify(description), /end-to-end|trusted/i);
});

test('an unencrypted network hop warns', async () => {
  const { describeTransport } = await load();
  const protection = server('ws://example.com');
  const description = describeTransport(protection, { kind: 'node' });
  assert.equal(description.level, 'warning');
  assert.match(
    bare(description.warning),
    /^Unencrypted connection to example.com/,
  );
  assert.equal(description.blocking, false);
  const ordinary = describeTransport(protection, { kind: 'ordinary' });
  assert.equal(ordinary.level, 'warning');
});

test('sealing all traffic in the session suppresses the warning', async () => {
  const { describeTransport } = await load();
  const all = describeTransport(sealed('ws://example.com', 'all'));
  assert.equal(bare(all.warning), '');
  assert.equal(all.level, 'basic');
  const selected = describeTransport(sealed('ws://example.com', 'selected'));
  assert.equal(selected.level, 'warning');
});

test('a hop that is not known may be unencrypted', async () => {
  const { describeTransport } = await load();
  for (const protection of [null, undefined, {}, { hops: [] }]) {
    const description = describeTransport(protection, { kind: 'node' });
    assert.equal(description.level, 'warning');
    assert.match(bare(description.warning), /unknown/);
  }
  const unknown = facts.describeProtection([facts.unknownHop()]);
  assert.equal(describeTransport(unknown).level, 'warning');
});

test('a connection that is closed has nothing to warn about', async () => {
  const { describeTransport } = await load();
  const protection = server('ws://example.com');
  const options = { kind: 'node', connected: false };
  const description = describeTransport(protection, options);
  assert.equal(description.level, 'idle');
  assert.equal(bare(description.label), 'Not connected');
  assert.equal(bare(description.warning), '');
});

test('a link inside the origin is local', async () => {
  const { describeTransport } = await load();
  const protection = facts.describeProtection([facts.portHop()]);
  const description = describeTransport(protection);
  assert.equal(description.level, 'local');
  assert.equal(bare(description.warning), '');
});

test('exemption needs a listed origin and loopback', async () => {
  const { describeTransport } = await load();
  const listed = { origins: ['http://localhost:8000'] };
  const local = server('ws://localhost:8000');
  const exempt = describeTransport(local, { development: listed });
  assert.equal(exempt.level, 'development');
  assert.equal(exempt.warning, '');
  assert.equal(bare(exempt.detail), 'Unencrypted local development server.');
  const unlisted = describeTransport(local, { development: { origins: [] } });
  assert.equal(unlisted.level, 'warning');
  const missing = describeTransport(local);
  assert.equal(missing.level, 'warning');
  const remote = server('ws://example.com:8000');
  const claimed = { origins: ['http://example.com:8000'] };
  const refused = describeTransport(remote, { development: claimed });
  assert.equal(refused.level, 'warning');
  const port = { origins: ['http://localhost:9000'] };
  const other = describeTransport(local, { development: port });
  assert.equal(other.level, 'warning');
});

test('loopback addresses are exempt only when listed', async () => {
  const { describeTransport } = await load();
  const development = {
    origins: ['http://127.0.0.1:8000', 'http://[::1]:8000', 'http://localhost'],
  };
  for (const url of [
    'ws://127.0.0.1:8000',
    'ws://[::1]:8000',
    'ws://localhost:80',
    'ws://localhost',
  ]) {
    const description = describeTransport(server(url), { development });
    assert.equal(description.level, 'development', url);
  }
  const description = describeTransport(server('ws://127.0.0.2:8000'), {
    development,
  });
  assert.equal(description.level, 'warning');
});

test('the listed origins are read from the configuration only', async () => {
  const { describeTransport } = await load();
  const protection = server('ws://localhost:8000');
  const claim = { origins: ['http://localhost:8000'] };
  const spoofed = { ...protection, development: claim };
  const hops = protection.hops.map((hop) => ({ ...hop, development: claim }));
  const options = { kind: 'node', development: { origins: [] } };
  assert.equal(describeTransport(spoofed, options).level, 'warning');
  const forged = { ...protection, hops };
  assert.equal(describeTransport(forged, options).level, 'warning');
  const named = { ...protection, endpoint: { ...protection.endpoint, claim } };
  assert.equal(describeTransport(named, options).level, 'warning');
});

test('a remote hop that claims to be local is not exempt', async () => {
  const { describeTransport } = await load();
  const protection = server('ws://example.com:8000');
  const hops = protection.hops.map((hop) => ({ ...hop, loopback: false }));
  const development = { origins: ['http://example.com:8000'] };
  const options = { development };
  assert.equal(
    describeTransport({ ...protection, hops }, options).level,
    'warning',
  );
  const spoof = hops.map((hop) => ({
    ...hop,
    name: 'localhost:8000@example.com',
  }));
  const claim = { origins: ['http://localhost:8000'] };
  const named = describeTransport(
    { ...protection, hops: spoof },
    { development: claim },
  );
  assert.equal(named.level, 'warning');
});

test('every unencrypted hop must be exempt', async () => {
  const { describeTransport } = await load();
  const local = facts.urlHop('websocket', 'ws://localhost:8000');
  const remote = facts.urlHop('websocket', 'ws://example.com:8000');
  const protection = facts.describeProtection([local, remote]);
  const development = { origins: ['http://localhost:8000'] };
  assert.equal(describeTransport(protection, { development }).level, 'warning');
});

test('a verified peer session is end-to-end encrypted', async () => {
  const { describeTransport } = await load();
  const direct = describeTransport(channel('direct', {}), { kind: 'mesh' });
  assert.equal(bare(direct.label), 'Direct, end-to-end encrypted');
  assert.equal(direct.level, 'protected');
  assert.equal(direct.warning, '');
  const relayed = describeTransport(channel('relay', {}), { kind: 'mesh' });
  assert.equal(
    bare(relayed.label),
    'Through a relay that sees only encrypted data',
  );
  assert.equal(relayed.level, 'protected');
  const unknown = describeTransport(channel('unknown', {}), { kind: 'mesh' });
  assert.equal(bare(unknown.label), 'End-to-end encrypted, route unknown');
});

test('a peer without a verified session is not verified', async () => {
  const { describeTransport } = await load();
  const options = { kind: 'swarm' };
  const direct = describeTransport(channel('direct'), options);
  assert.equal(bare(direct.label), 'Direct connection, peer not verified');
  assert.equal(direct.level, 'basic');
  assert.equal(direct.warning, '');
  const relay = describeTransport(channel('relay'), options);
  assert.equal(bare(relay.label), 'Through a relay, peer not verified');
  const unknown = describeTransport(channel('unknown'), options);
  assert.equal(bare(unknown.label), 'Peer connection, peer not verified');
  const pending = describeTransport(channel('direct', { state: 'pending' }));
  assert.equal(bare(pending.label), 'Direct connection, peer not verified');
  const unverified = { peer: { ...PEER, verified: false } };
  const rejected = describeTransport(channel('direct', unverified));
  assert.equal(bare(rejected.label), 'Direct connection, peer not verified');
});

test('a failed session is a blocking notice with a retry', async () => {
  const { describeTransport } = await load();
  const hops = [
    facts.serviceWorkerHop(),
    facts.urlHop('websocket', 'wss://a.b'),
  ];
  const node = describeTransport(failed('EUNTRUSTED', hops), { kind: 'node' });
  assert.equal(node.level, 'blocked');
  assert.equal(node.blocking, true);
  assert.equal(node.retry, true);
  assert.equal(node.review, true);
  assert.equal(node.code, 'EUNTRUSTED');
  assert.match(bare(node.label), /EUNTRUSTED/);
  const mesh = describeTransport(failed('EUNTRUSTED', hops), { kind: 'mesh' });
  assert.equal(mesh.review, false);
  assert.equal(mesh.retry, true);
  for (const code of ['EHANDSHAKE', 'ERECORD']) {
    const description = describeTransport(failed(code, hops), { kind: 'node' });
    assert.equal(description.level, 'blocked');
    assert.equal(description.code, code);
    assert.equal(description.review, false);
    assert.notEqual(description.detail, '');
  }
});

test('a missing session is not a failure of an ordinary link', async () => {
  const { describeTransport } = await load();
  const hops = [facts.urlHop('websocket', 'wss://a.b')];
  const endpoint = { state: 'unavailable', code: 'EPROTECTION' };
  const protection = facts.describeProtection(hops, endpoint);
  const description = describeTransport(protection, { kind: 'ordinary' });
  assert.equal(description.level, 'basic');
  assert.equal(description.blocking, false);
});

test('a node that offers no session blocks, and says why', async () => {
  const { describeTransport } = await load();
  const hops = [facts.urlHop('websocket', 'wss://a.b')];
  const endpoint = { state: 'unavailable', code: 'EPROTECTION' };
  const protection = facts.describeProtection(hops, endpoint);
  const description = describeTransport(protection, { kind: 'node' });
  assert.equal(description.level, 'blocked');
  assert.equal(description.blocking, true);
  assert.equal(description.code, 'EPROTECTION');
  assert.equal(bare(description.label), 'Connection blocked (EPROTECTION)');
  assert.equal(
    bare(description.detail),
    'The server does not support protected sessions.',
  );
  assert.equal(description.review, false);
  assert.equal(description.retry, true);
  const closed = describeTransport(protection, {
    kind: 'node',
    canRetry: false,
  });
  assert.equal(closed.retry, false);
});

test('a refused node link blocks although it is not connected', async () => {
  const { describeTransport } = await load();
  const hops = [facts.urlHop('websocket', 'wss://a.b')];
  const options = { kind: 'node', connected: false };
  const refused = failed('EUNTRUSTED', hops);
  const description = describeTransport(refused, options);
  assert.equal(description.level, 'blocked');
  assert.equal(description.code, 'EUNTRUSTED');
  assert.equal(description.review, true);
  const endpoint = { state: 'unavailable', code: 'EPROTECTION' };
  const missing = facts.describeProtection(hops, endpoint);
  assert.equal(describeTransport(missing, options).level, 'blocked');
  const mesh = describeTransport(refused, { kind: 'mesh', connected: false });
  assert.equal(mesh.level, 'idle');
  const closed = describeTransport(server('wss://a.b'), options);
  assert.equal(closed.level, 'idle');
});

test('a node whose key matches its pin is a trusted server', async () => {
  const { describeTransport } = await load();
  const protection = sealed('wss://example.com', 'selected');
  const pinned = protection.endpoint.peer.fingerprint;
  const description = describeTransport(protection, { kind: 'node', pinned });
  assert.equal(bare(description.label), 'Trusted server example.com');
  assert.equal(description.level, 'basic');
  assert.equal(bare(description.warning), '');
  assert.match(bare(description.detail), /pinned key/);
  assert.match(bare(description.detail), /TLS/);
  assert.match(bare(description.detail), /can read/);
  assert.doesNotMatch(description.detail, /end-to-end/i);
});

test('a node is trusted only with every condition at once', async () => {
  const { describeTransport } = await load();
  const protection = sealed('wss://example.com', 'selected');
  const { endpoint } = protection;
  const pinned = endpoint.peer.fingerprint;
  const node = { kind: 'node', pinned };
  const trusted = (value, options = node) =>
    /^Trusted server/.test(bare(describeTransport(value, options).label));
  assert.equal(trusted(protection), true);
  assert.equal(trusted(protection, { kind: 'node' }), false);
  assert.equal(trusted(protection, { kind: 'node', pinned: '' }), false);
  assert.equal(
    trusted(protection, { kind: 'node', pinned: 'sha-256:cd' }),
    false,
  );
  assert.equal(trusted(protection, { kind: 'node', pinned: 7 }), false);
  assert.equal(trusted(protection, { kind: 'ordinary', pinned }), false);
  assert.equal(trusted(protection, { kind: 'mesh', pinned }), false);
  const peer = { ...endpoint.peer, verified: false };
  assert.equal(
    trusted({ ...protection, endpoint: { ...endpoint, peer } }),
    false,
  );
  const pending = { ...endpoint, state: 'pending' };
  assert.equal(trusted({ ...protection, endpoint: pending }), false);
  const keyless = { ...endpoint, peer: null };
  assert.equal(trusted({ ...protection, endpoint: keyless }), false);
  const plain = sealed('ws://example.com', 'selected');
  const insecure = describeTransport(plain, node);
  assert.equal(insecure.level, 'warning');
  assert.doesNotMatch(insecure.label, /Trusted/);
});

test('sealing all hides the warning of a node only when pinned', async () => {
  const { describeTransport } = await load();
  const protection = sealed('ws://example.com', 'all');
  const pinned = protection.endpoint.peer.fingerprint;
  const loose = describeTransport(protection, { kind: 'node' });
  assert.equal(loose.level, 'warning');
  const other = describeTransport(protection, { kind: 'node', pinned: 'x' });
  assert.equal(other.level, 'warning');
  const match = describeTransport(protection, { kind: 'node', pinned });
  assert.equal(match.level, 'basic');
  assert.equal(match.warning, '');
  assert.doesNotMatch(match.label, /Trusted/);
});

test('an encryption policy refusal blocks without a node review', async () => {
  const { describeTransport } = await load();
  const hops = [facts.urlHop('websocket', 'ws://a.b')];
  const endpoint = { state: 'off', code: 'EUNENCRYPTED' };
  const protection = facts.describeProtection(hops, endpoint);
  const description = describeTransport(protection, { kind: 'node' });
  assert.equal(description.level, 'blocked');
  assert.equal(description.review, false);
  assert.equal(description.retry, true);
});

test('application encryption is read from the application', async () => {
  const { describeApplication } = await load();
  const description = describeApplication(true);
  assert.equal(
    bare(description.label),
    'End-to-end encrypted; the server stores ciphertext',
  );
  assert.equal(description.level, 'protected');
  assert.equal(describeApplication(false), null);
  assert.equal(describeApplication(server('wss://example.com')), null);
  assert.equal(describeApplication(undefined), null);
});

test('forwarded media names who can see and hear it', async () => {
  const { describeRelayedMedia } = await load();
  assert.equal(
    bare(describeRelayedMedia('Ann')),
    'via Ann, who can see and hear it',
  );
  assert.equal(
    describeRelayedMedia(''),
    'via a participant, who can see and hear it',
  );
});

test('the most severe description wins', async () => {
  const { describeTransport, worstOf } = await load();
  const calm = describeTransport(server('wss://example.com'));
  const loud = describeTransport(server('ws://example.com'));
  assert.equal(worstOf([calm, loud, calm]), loud);
  assert.equal(worstOf([]), null);
});

test('a plain hop next to a peer hop still warns', async () => {
  const { describeTransport } = await load();
  const fingerprints = { local: LOCAL, remote: REMOTE };
  const peer = facts.webrtcHop('peer-1', { fingerprints, route: 'direct' });
  const plain = facts.urlHop('websocket', 'ws://example.com');
  const hops = [plain, peer];
  const protection = facts.describeProtection(hops);
  const description = describeTransport(protection, { kind: 'mesh' });
  assert.equal(description.level, 'warning');
  assert.match(
    bare(description.warning),
    /^Unencrypted connection to example.com/,
  );
  const first = facts.describeProtection([peer, plain]);
  assert.equal(describeTransport(first).level, 'warning');
  const secure = facts.urlHop('websocket', 'wss://example.com');
  const through = facts.describeProtection([secure, peer]);
  assert.equal(describeTransport(through).level, 'basic');
  assert.doesNotMatch(describeTransport(through).label, /Direct/);
});

test('sealed traffic is recomputed from the session', async () => {
  const { describeTransport } = await load();
  const plain = server('ws://example.com');
  const claimed = { ...plain, ordinary: 'endpoint' };
  assert.equal(describeTransport(claimed).level, 'warning');
  const endpoint = {
    ...plain.endpoint,
    state: 'established',
    sealing: 'all',
    peer: { ...PEER, verified: false },
  };
  const unverified = { ...plain, endpoint, ordinary: 'endpoint' };
  const description = describeTransport(unverified);
  assert.equal(description.level, 'warning');
  const missing = { ...endpoint, peer: null };
  assert.equal(
    describeTransport({ ...plain, endpoint: missing }).level,
    'warning',
  );
  const pending = { ...endpoint, state: 'pending', peer: { ...PEER } };
  assert.equal(
    describeTransport({ ...plain, endpoint: pending }).level,
    'warning',
  );
  const selected = { ...endpoint, sealing: 'selected', peer: { ...PEER } };
  assert.equal(
    describeTransport({ ...plain, endpoint: selected }).level,
    'warning',
  );
  const sealedAll = { ...endpoint, peer: { ...PEER } };
  const sealed = describeTransport({ ...plain, endpoint: sealedAll });
  assert.equal(sealed.level, 'basic');
  assert.equal(sealed.warning, '');
});

test('a peer is verified by a bound, verified session', async () => {
  const { describeTransport } = await load();
  const verified = channel('direct', {});
  const unaccepted = {
    ...verified.endpoint,
    peer: { ...PEER, verified: false },
  };
  const forged = { ...verified, endpoint: unaccepted };
  const hop = forged.hops[0];
  assert.equal(hop.authenticated, 'verified');
  const description = describeTransport(forged, { kind: 'mesh' });
  assert.equal(bare(description.label), 'Direct connection, peer not verified');
  assert.equal(description.level, 'basic');
  const unbound = { ...verified.endpoint, binding: 'none' };
  const loose = describeTransport({ ...verified, endpoint: unbound });
  assert.equal(bare(loose.label), 'Direct connection, peer not verified');
  const clear = verified.hops.map((item) => ({ ...item, encryption: 'none' }));
  const plain = describeTransport({ ...verified, hops: clear });
  assert.equal(plain.level, 'warning');
});

test('only hops that are local count as on this device', async () => {
  const { describeTransport } = await load();
  const hop = { ...facts.urlHop('websocket', 'ws://example.com') };
  const base = facts.describeProtection([hop]);
  const claim = (fields) => ({ ...base, hops: [{ ...hop, ...fields }] });
  assert.equal(describeTransport(claim({ network: 'yes' })).level, 'warning');
  assert.equal(describeTransport(claim({ network: 1 })).level, 'warning');
  assert.equal(
    describeTransport(claim({ network: undefined })).level,
    'warning',
  );
  assert.equal(describeTransport(claim({ network: false })).level, 'warning');
  const port = facts.describeProtection([facts.portHop()]);
  assert.equal(describeTransport(port).level, 'local');
  const odd = { ...port, hops: [{ ...port.hops[0], link: 'websocket' }] };
  assert.equal(describeTransport(odd).level, 'warning');
  const strange = { ...port, hops: ['port', null] };
  assert.equal(describeTransport(strange).level, 'warning');
  const mixed = { ...hop, encryption: 'maybe' };
  assert.equal(describeTransport({ ...base, hops: [mixed] }).level, 'warning');
});

test('the time of the next automatic retry is told in words', async () => {
  const { describeRetry } = await load();
  const now = Date.UTC(2026, 0, 2, 3, 4, 5);
  assert.equal(describeRetry(0, now), '');
  assert.equal(describeRetry(Number.NaN, now), '');
  assert.equal(describeRetry(now, now), 'Retrying now.');
  assert.equal(describeRetry(now - 1000, now), 'Retrying now.');
  const text = bare(describeRetry(now + 30_000, now));
  assert.match(text, /^Automatic retry at \d{1,2}[:.]\d{2}[:.]\d{2}/);
  const clock = new Intl.DateTimeFormat('en', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(now + 30_000);
  assert.equal(text, `Automatic retry at ${clock}.`);
});

test('a blocked connection offers a retry only when one can run', async () => {
  const { describeTransport } = await load();
  const hops = [
    facts.serviceWorkerHop(),
    facts.urlHop('websocket', 'wss://a.b'),
  ];
  const protection = failed('EHANDSHAKE', hops);
  const options = { kind: 'node', canRetry: false };
  assert.equal(describeTransport(protection, options).retry, false);
  assert.equal(describeTransport(protection, options).blocking, true);
  assert.equal(describeTransport(protection, { kind: 'node' }).retry, true);
});

test('a link that is being built says that it connects', async () => {
  const { describeConnecting } = await load();
  const description = describeConnecting('mesh');
  assert.equal(bare(description.label), 'Connecting…');
  assert.equal(description.level, 'idle');
  assert.equal(description.blocking, false);
  assert.equal(description.kind, 'mesh');
});
