'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { flush, stubProperty } = require('./fakes.js');

const load = () => import('../application/static/call.js');

const person = (endpoint, joined) => ({
  endpoint,
  joined,
  peer: endpoint,
  nick: endpoint,
});

const stateOf = (call, version, participants, lobby = []) => ({
  call,
  version,
  participants,
  lobby,
});

const createApi = () => {
  const call = {
    joined: [],
    left: [],
    pings: [],
    signals: [],
    joinResult: null,
    on() {},
    async join(args) {
      call.joined.push(args);
      return call.joinResult;
    },
    leave(args) {
      call.left.push(args);
      return true;
    },
    ping(args) {
      call.pings.push(args);
      return true;
    },
    signal(args) {
      call.signals.push(args);
      return true;
    },
  };
  return { call };
};

const createConnections = (order, receivers = null) => {
  const connections = [];
  const connection = () => {
    const listeners = new Map();
    const created = {
      closed: false,
      peerId: '',
      opened: null,
      tracks: [],
      channel: null,
      received: [],
      receiver: (slot) => receivers?.get(created.peerId)?.get(slot) ?? null,
      unsubscribe: null,
      open(options) {
        created.peerId = options.peerId;
        created.opened = {
          role: options.role,
          media: options.media,
          localId: options.localId,
          peerId: options.peerId,
          configuration: options.configuration,
        };
        created.signaling = options.signaling;
        const listener = (message) => created.received.push(message);
        created.unsubscribe = options.signaling.subscribe(listener);
        order.push(`open:${options.peerId}`);
        const channel = {
          readyState: 'open',
          sent: [],
          send(text) {
            channel.sent.push(text);
          },
        };
        created.channel = channel;
        return Promise.resolve(channel);
      },
      close() {
        if (created.closed) return;
        created.closed = true;
        const unsubscribe = created.unsubscribe;
        created.unsubscribe = null;
        if (typeof unsubscribe === 'function') unsubscribe();
        order.push(`close:${created.peerId}`);
        created.emit('close');
      },
      setTrack(slot, track) {
        created.tracks.push({ slot, track });
        return Promise.resolve();
      },
      on(name, listener) {
        const list = listeners.get(name) ?? [];
        list.push(listener);
        listeners.set(name, list);
      },
      off(name, listener) {
        const list = listeners.get(name) ?? [];
        const index = list.indexOf(listener);
        if (index >= 0) list.splice(index, 1);
      },
      emit(name, value) {
        const list = (listeners.get(name) ?? []).slice();
        for (const listener of list) listener(value);
      },
    };
    connections.push(created);
    return created;
  };
  return { connections, connection };
};

const configuration = { iceServers: [] };
const ice = async () => configuration;

test('ICE diagnostics show relay policy and TURN setup', async (t) => {
  const { CallSession } = await load();
  const links = createConnections([]);
  const call = 'room';
  const session = new CallSession({
    api: createApi(),
    endpoint: 'ada',
    call,
    chat: 'general',
    ice,
    connection: links.connection,
  });
  t.after(() => session.receive('ended', { call }));
  const people = [person('ada', 5), person('bob', 1)];
  session.receive('state', stateOf(call, 1, people));
  assert.equal(session.iceState('bob'), '');
  await flush();
  const iceServers = [{ urls: 'stun:example.org' }];
  links.connections[0].peerConnection = {
    iceConnectionState: 'checking',
    getConfiguration: () => ({ iceTransportPolicy: 'relay', iceServers }),
  };
  const plain = (text) => `${text}`.replace(/[\u2068\u2069]/g, '');
  assert.equal(
    plain(session.iceState('bob')),
    'ICE checking\nNo TURN server · relay only',
  );
  iceServers.push({ urls: ['turns:example.org'], credential: 'secret' });
  assert.equal(
    plain(session.iceState('bob')),
    'ICE checking\nTURN configured · relay only',
  );
  const locale = await import('../application/static/locale.js');
  t.after(() => locale.setLanguage('en'));
  await locale.loadLanguage('ru');
  assert.match(plain(session.iceState('bob')), /^ICE проверка\n/);
});

test('router replays, drops, expires, and unsubscribes', async () => {
  const { SignalRouter } = await load();
  const call = 'room';
  const to = 'ada';
  const from = 'bob';
  const send = (router, message) => {
    router.deliver({ call, from, to, message });
  };
  const replay = new SignalRouter({ ttlMs: 1000 });
  send(replay, 'one');
  send(replay, 'two');
  const ordered = [];
  replay.subscribe(call, to, from, (message) => ordered.push(message));
  assert.deepEqual(ordered, ['one', 'two']);

  const limited = new SignalRouter({ limit: 2, ttlMs: 1000 });
  send(limited, 'a');
  send(limited, 'b');
  send(limited, 'c');
  const kept = [];
  limited.subscribe(call, to, from, (message) => kept.push(message));
  assert.deepEqual(kept, ['b', 'c']);

  const quiet = new SignalRouter({ ttlMs: 1000 });
  const heard = [];
  send(quiet, 'kept');
  const stop = quiet.subscribe(call, to, from, (message) => {
    heard.push(message);
  });
  assert.deepEqual(heard, ['kept']);
  stop();
  send(quiet, 'later');
  assert.deepEqual(heard, ['kept']);
  const drained = [];
  quiet.subscribe(call, to, from, (message) => drained.push(message));
  assert.deepEqual(drained, ['later']);

  const expiring = new SignalRouter({ ttlMs: 40 });
  send(expiring, 'stale');
  await delay(120);
  const missed = [];
  expiring.subscribe(call, to, from, (message) => missed.push(message));
  assert.deepEqual(missed, []);
});

test('later join offers and a tie uses the larger endpoint', async () => {
  const { isOfferer } = await load();
  const early = { endpoint: 'zoe', joined: 1 };
  const late = { endpoint: 'ada', joined: 2 };
  assert.equal(isOfferer(late, early), true);
  assert.equal(isOfferer(early, late), false);
  const ada = { endpoint: 'ada', joined: 10 };
  const bob = { endpoint: 'bob', joined: 10 };
  assert.equal(isOfferer(bob, ada), true);
  assert.equal(isOfferer(ada, bob), false);
});

test('delayOf follows the reconnect schedule', async () => {
  const { delayOf } = await load();
  assert.equal(delayOf(0), 1000);
  assert.equal(delayOf(1), 2000);
  assert.equal(delayOf(2), 5000);
  assert.equal(delayOf(3), 10000);
  assert.equal(delayOf(9), 10000);
});

test('session ignores a lower version', async (t) => {
  const { CallSession } = await load();
  const order = [];
  const links = createConnections(order);
  const api = createApi();
  const call = 'room';
  const session = new CallSession({
    api,
    endpoint: 'ada',
    call,
    chat: 'general',
    ice,
    connection: links.connection,
  });
  t.after(() => session.receive('ended', { call }));
  const ada = person('ada', 1);
  session.receive('state', stateOf(call, 2, [ada, person('bob', 1)]));
  await flush();
  session.receive('state', stateOf(call, 1, [ada, person('cara', 3)]));
  await flush();
  assert.deepEqual(order, ['open:bob']);
  assert.equal(links.connections.length, 1);
});

test('a dropped participant is closed before the new link', async (t) => {
  const { CallSession } = await load();
  const order = [];
  const links = createConnections(order);
  const api = createApi();
  const call = 'room';
  const session = new CallSession({
    api,
    endpoint: 'ada',
    call,
    chat: 'general',
    ice,
    connection: links.connection,
  });
  t.after(() => session.receive('ended', { call }));
  const ada = person('ada', 1);
  session.receive('state', stateOf(call, 1, [ada, person('bob', 1)]));
  await flush();
  session.receive('state', stateOf(call, 2, [ada, person('cara', 4)]));
  await flush();
  assert.deepEqual(order, ['open:bob', 'close:bob', 'open:cara']);
});

test('a guest arriving during preview does not join the host', async (t) => {
  const { CallSession } = await load();
  const api = createApi();
  const call = 'room';
  const links = createConnections([]);
  const timers = [];
  const session = new CallSession({
    api,
    call,
    endpoint: 'ada',
    ice,
    schedule: (run) => timers.push(run),
    connection: links.connection,
  });
  t.after(() => session.receive('ended', { call }));
  const state = stateOf(call, 2, [person('ada', 1), person('bob', 2)]);
  session.begin();
  session.receive('state', state);
  await flush();
  assert.equal(session.phase, 'prejoin');
  assert.equal(links.connections.length, 0);
  timers.shift()();
  assert.deepEqual(api.call.pings, [{ call, endpoint: 'ada' }]);
  const signal = (message) => {
    session.receive('signal', { call, from: 'bob', to: 'ada', message });
  };
  const description = { type: 'offer', sdp: 'v=1' };
  signal({ description, generation: 'old' });
  signal({ candidate: {}, generation: 'old' });
  const candidate = { candidate: {}, generation: 'new' };
  const offer = { description, generation: 'new' };
  signal(candidate);
  signal(offer);
  api.call.joinResult = { status: 'joined', state };
  await session.join({});
  await flush();
  assert.equal(session.phase, 'joined');
  assert.equal(links.connections.length, 1);
  assert.deepEqual(links.connections[0].received, [candidate, offer]);
});

test('the later joiner offers and signaling uses the router', async (t) => {
  const { CallSession, LINK_SLOTS } = await load();
  const order = [];
  const links = createConnections(order);
  const api = createApi();
  const call = 'room';
  const session = new CallSession({
    api,
    endpoint: 'ada',
    call,
    chat: 'general',
    ice,
    connection: links.connection,
  });
  t.after(() => session.receive('ended', { call }));
  const ada = person('ada', 5);
  const bob = person('bob', 2);
  session.receive('state', stateOf(call, 1, [ada, bob]));
  await flush();
  const opened = links.connections[0].opened;
  assert.equal(opened.role, 'offerer');
  assert.deepEqual(opened.media, LINK_SLOTS);
  assert.equal(opened.localId, 'ada');
  assert.equal(opened.peerId, 'bob');
  assert.equal(opened.configuration, configuration);

  const early = createConnections([]);
  const other = new CallSession({
    api: createApi(),
    endpoint: 'ada',
    call,
    chat: 'general',
    ice,
    connection: early.connection,
  });
  t.after(() => other.receive('ended', { call }));
  const first = person('ada', 1);
  const second = person('bob', 5);
  other.receive('state', stateOf(call, 1, [first, second]));
  await flush();
  assert.equal(early.connections[0].opened.role, 'answerer');

  const heard = [];
  const message = { type: 'ping', time: 1 };
  links.connections[0].signaling.subscribe((item) => heard.push(item));
  session.receive('signal', { call, from: 'bob', to: 'ada', message });
  session.receive('signal', { call, from: 'bob', to: 'cara', message });
  assert.deepEqual(heard, [message]);
  await links.connections[0].signaling.send(message);
  const sent = [{ call, from: 'ada', to: 'bob', message }];
  assert.deepEqual(api.call.signals, sent);
});

test('setTrack reaches the current link and a link opened later', async (t) => {
  const { CallSession } = await load();
  const links = createConnections([]);
  const api = createApi();
  const call = 'room';
  const session = new CallSession({
    api,
    endpoint: 'ada',
    call,
    chat: 'general',
    ice,
    connection: links.connection,
  });
  t.after(() => session.receive('ended', { call }));
  const ada = person('ada', 1);
  const track = { id: 'mic' };
  session.receive('state', stateOf(call, 1, [ada, person('bob', 1)]));
  await flush();
  session.setTrack('mic', track);
  session.setTrack('camera', null);
  const bob = links.connections[0];
  assert.deepEqual(bob.tracks, [
    { slot: 'mic', track },
    { slot: 'camera', track: null },
  ]);
  const cara = person('cara', 3);
  session.receive('state', stateOf(call, 2, [ada, person('bob', 1), cara]));
  await flush();
  assert.deepEqual(links.connections[1].tracks, [
    { slot: 'mic', track },
    { slot: 'camera', track: null },
  ]);
});

test('the session leaves page events to the application', async () => {
  const { CallSession } = await load();
  const api = createApi();
  const previous = globalThis.addEventListener;
  const listeners = [];
  globalThis.addEventListener = (name, listener) => {
    listeners.push({ name, listener });
  };
  try {
    const session = new CallSession({
      api,
      endpoint: 'ada',
      call: 'room',
      ice,
    });
    assert.deepEqual(listeners, []);
    const leaving = session.leave();
    assert.deepEqual(api.call.left, [{ call: 'room', endpoint: 'ada' }]);
    await leaving;
    assert.equal(session.phase, 'idle');
  } finally {
    if (previous) globalThis.addEventListener = previous;
    else delete globalThis.addEventListener;
  }
});

test('a finished session releases the call events', async () => {
  const { CallSession } = await load();
  const finish = [
    (session) => session.leave(),
    (session) => session.close(),
    (session) => session.receive('ended', { call: 'room' }),
  ];
  for (const close of finish) {
    const api = createApi();
    const listeners = new Set();
    api.call.on = (name, listener) => listeners.add(listener);
    api.call.off = (name, listener) => listeners.delete(listener);
    const options = { api, endpoint: 'ada', call: 'room', ice };
    const session = new CallSession(options);
    let closed = 0;
    session.on('close', () => closed++);
    assert.ok(listeners.size > 0);
    await close(session);
    assert.equal(listeners.size, 0);
    assert.equal(closed, 1);
  }
});

test('ended closes links and returns to idle', async (t) => {
  const { CallSession } = await load();
  const order = [];
  const links = createConnections(order);
  const api = createApi();
  const call = 'room';
  const session = new CallSession({
    api,
    endpoint: 'ada',
    call,
    chat: 'general',
    ice,
    connection: links.connection,
  });
  t.after(() => session.receive('ended', { call }));
  const phases = [];
  session.on('state', (phase) => phases.push(phase));
  const people = [person('ada', 1), person('bob', 2)];
  session.receive('state', stateOf(call, 1, people));
  await flush();
  session.receive('ended', { call: 'other', by: 'ada' });
  assert.equal(links.connections[0].closed, false);
  session.receive('ended', { call, by: 'ada' });
  assert.equal(session.phase, 'idle');
  assert.equal(links.connections[0].closed, true);
  assert.equal(order.includes('close:bob'), true);
  assert.equal(phases.at(-1), 'idle');
});

test('join failure returns to idle and resume sends the record', async (t) => {
  const { CallSession } = await load();
  const api = createApi();
  const call = 'room';
  const session = new CallSession({
    api,
    endpoint: 'ada',
    call,
    chat: 'general',
    ice,
  });
  t.after(() => session.receive('ended', { call }));
  const phases = [];
  session.on('state', (phase) => phases.push(phase));
  session.begin();
  api.call.join = async () => {
    throw new Error('call/full');
  };
  await assert.rejects(() => session.join({ nick: 'Ada' }), /call\/full/);
  assert.equal(session.phase, 'idle');
  assert.deepEqual(phases, ['prejoin', 'joining', 'idle']);

  const resumed = createApi();
  const next = new CallSession({
    api: resumed,
    endpoint: 'ada',
    call,
    chat: 'general',
    ice,
  });
  t.after(() => next.receive('ended', { call }));
  resumed.call.joinResult = { status: 'lobby' };
  await next.join({ nick: 'Ada', token: 'secret' });
  assert.equal(next.phase, 'lobby');
  const record = { call, chat: 'general', host: 'ada', started: 9 };
  resumed.call.joinResult = {
    status: 'joined',
    state: stateOf(call, 1, [person('ada', 9)]),
  };
  await next.resume(record);
  const sent = resumed.call.joined[1];
  assert.equal(sent.resume, true);
  assert.equal(sent.nick, 'Ada');
  assert.equal(sent.host, 'ada');
  assert.equal(sent.started, 9);
  assert.equal(sent.chat, 'general');
  assert.equal(next.phase, 'joined');
});

test('offerer backs off and answerer reopens at once', async (t) => {
  const { CallSession } = await load();
  const planned = [];
  const schedule = (callback, timeoutMs) => {
    const id = planned.length + 1;
    planned.push({ callback, timeoutMs, id });
    return id;
  };
  const links = createConnections([]);
  const api = createApi();
  const call = 'room';
  const session = new CallSession({
    api,
    endpoint: 'ada',
    call,
    chat: 'general',
    ice,
    schedule,
    connection: links.connection,
  });
  t.after(() => session.receive('ended', { call }));
  const track = { id: 'mic' };
  session.setTrack('mic', track);
  const ada = person('ada', 5);
  const bob = person('bob', 1);
  session.receive('state', stateOf(call, 1, [ada, bob]));
  assert.equal(session.linkState('bob'), 'connecting');
  await flush();
  assert.equal(links.connections[0].opened.role, 'offerer');
  assert.equal(session.linkState('bob'), 'connected');
  assert.equal(planned[0].timeoutMs, 10000);
  links.connections[0].emit('close');
  assert.equal(session.linkState('bob'), 'reconnecting');
  assert.equal(planned[1].timeoutMs, 1000);
  planned[1].callback();
  await flush();
  assert.equal(links.connections[1].opened.role, 'offerer');
  assert.equal(session.linkState('bob'), 'connected');
  assert.deepEqual(links.connections[1].tracks, [{ slot: 'mic', track }]);
  links.connections[1].emit('close');
  assert.equal(planned.at(-1).timeoutMs, 1000);

  const earlyPlanned = [];
  const earlySchedule = (callback, timeoutMs) => {
    earlyPlanned.push({ callback, timeoutMs });
    return earlyPlanned.length;
  };
  const earlyLinks = createConnections([]);
  const early = new CallSession({
    api: createApi(),
    endpoint: 'ada',
    call,
    chat: 'general',
    ice,
    schedule: earlySchedule,
    connection: earlyLinks.connection,
  });
  t.after(() => early.receive('ended', { call }));
  const first = person('ada', 1);
  const second = person('bob', 5);
  early.receive('state', stateOf(call, 1, [first, second]));
  await flush();
  assert.equal(earlyLinks.connections[0].opened.role, 'answerer');
  const before = earlyPlanned.length;
  earlyLinks.connections[0].emit('close');
  await flush();
  assert.equal(earlyPlanned.length, before);
  assert.equal(earlyLinks.connections.length, 2);
  assert.equal(earlyLinks.connections[1].opened.role, 'answerer');
});

test('new offers replace pending and connected answerers', async (t) => {
  const { CallSession } = await load();
  const links = createConnections([]);
  const pending = links.connection();
  const { open } = pending;
  pending.open = (options) => void open(options);
  const api = createApi();
  const call = 'room';
  const session = new CallSession({
    api,
    endpoint: 'ada',
    call,
    chat: 'general',
    ice,
    connection: () => (pending.opened ? links.connection() : pending),
  });
  t.after(() => session.receive('ended', { call }));
  const ada = person('ada', 1);
  const bob = person('bob', 5);
  session.receive('state', stateOf(call, 1, [ada, bob]));
  await flush();
  const offer = (generation) => {
    const description = { type: 'offer', sdp: 'v=1' };
    const message = { description, generation };
    session.receive('signal', { call, from: 'bob', to: 'ada', message });
    return message;
  };
  const first = offer('gen-1');
  const second = offer('gen-2');
  await flush();
  assert.deepEqual(pending.received, [first]);
  assert.equal(pending.closed, true);
  const connected = links.connections[1];
  assert.deepEqual(connected.received, [second]);
  offer('gen-2');
  await flush();
  assert.equal(links.connections.length, 2);
  const third = offer('gen-3');
  await flush();
  assert.equal(connected.closed, true);
  assert.equal(links.connections[2].opened.role, 'answerer');
  assert.deepEqual(links.connections[2].received, [third]);
});

test('session publishes the routed roster in version order', async (t) => {
  const { CallSession } = await load();
  const api = createApi();
  const links = createConnections([]);
  const events = new Map();
  api.call.on = (name, listener) => events.set(name, listener);
  const call = 'room';
  const ada = person('ada', 1);
  const bob = person('bob', 2);
  const session = new CallSession({
    api,
    call,
    endpoint: 'ada',
    ice,
    connection: links.connection,
  });
  t.after(() => session.receive('ended', { call }));
  const rosters = [];
  session.on('roster', (state) => rosters.push(state));
  const initial = stateOf(call, 1, [ada]);
  const joined = stateOf(call, 2, [ada, bob]);
  api.call.joinResult = { status: 'joined', state: initial };
  await session.join({});
  const remoteState = events.get('state');
  remoteState(joined);
  remoteState(initial);
  remoteState(stateOf('different-room', 3, [ada]));
  assert.deepEqual(rosters, [initial, joined]);
});

test('stage publishes late capture and honors mute', async () => {
  const { CallStage } = await import('../application/static/stage.js');
  const stage = new CallStage(null, { nick: () => 'Ada' });
  const tracks = new Map();
  const pending = Promise.withResolvers();
  stage.session = {
    phase: 'joining',
    join: () => pending.promise,
    setTrack: (slot, track) => tracks.set(slot, track),
  };
  stage.mode = 'prejoin';
  stage.mount = (mode) => {
    stage.mode = mode;
  };
  stage.updateServer = async () => {};
  stage.media = {
    micOn: false,
    micTrack: null,
    cameraOn: true,
    cameraTrack: null,
    resume() {},
  };
  const joining = stage.join();
  assert.equal(tracks.size, 0);
  const mic = { enabled: true };
  stage.media.micTrack = mic;
  stage.session.phase = 'joined';
  pending.resolve({ status: 'joined' });
  await joining;
  assert.equal(tracks.get('mic'), mic);
  assert.equal(mic.enabled, false);
});

test('a cancelled join discards its late roster', async () => {
  const { CallSession } = await load();
  const api = createApi();
  const pending = Promise.withResolvers();
  api.call.join = () => pending.promise;
  const call = 'room';
  const session = new CallSession({ api, call, endpoint: 'ada', ice });
  session.on('roster', () => assert.fail('cancelled roster'));
  const joining = session.join({});
  await session.leave();
  const state = stateOf(call, 1, [person('ada', 1)]);
  pending.resolve({ status: 'joined', state });
  assert.equal(await joining, null);
  assert.equal(session.phase, 'idle');
});

test('stage restores retained receivers after partial resume', async (t) => {
  const { CallSession } = await load();
  const { CallStage } = await import('../application/static/stage.js');
  const { CallLevels } = await import('../application/static/media.js');
  const volume = await import('../application/static/call-volume.js');
  const install = (name, value) => stubProperty(t, globalThis, name, value);
  class Stream {
    constructor(tracks) {
      this.tracks = tracks;
    }

    getAudioTracks() {
      return this.tracks;
    }
  }
  const createAudio = () => ({
    dataset: {},
    srcObject: null,
    volume: 1,
    removed: false,
    play: async () => undefined,
    remove() {
      this.removed = true;
    },
  });
  install('MediaStream', Stream);
  install('document', { createElement: createAudio });
  const call = 'room';
  const ada = { ...person('ada', 1), mic: true, camera: true, screen: false };
  const bob = { ...person('bob', 2), mic: true, camera: true, screen: true };
  const slots = ['mic', 'camera', 'screen', 'screenAudio'];
  const remote = new Map();
  for (const slot of slots) {
    const track = new EventTarget();
    track.readyState = 'live';
    track.muted = false;
    remote.set(slot, {
      track,
      getSynchronizationSources: () => [{ audioLevel: 0.4 }],
    });
  }
  const api = createApi();
  const links = createConnections([], new Map([['bob', remote]]));
  const session = new CallSession({
    api,
    call,
    endpoint: 'ada',
    ice,
    connection: links.connection,
  });
  t.after(() => session.receive('ended', { call }));
  const stage = new CallStage(null, { nick: () => 'Ada' });
  stage.session = session;
  stage.media = { level: 0, micOn: false, applySink: async () => undefined };
  const saved = new Map();
  const storage = {
    getItem: (key) => (saved.has(key) ? saved.get(key) : null),
    setItem: (key, value) => {
      saved.set(key, `${value}`);
    },
  };
  stage.volume = new volume.ParticipantVolume(assert.fail, storage);
  stage.volume.set('bob', 50);
  stage.levels = new CallLevels(session, stage.media, () => stage.people);
  const initial = stateOf(call, 1, [ada, bob]);
  session.receive('state', initial);
  await flush();
  stage.onCallState(initial);
  for (const slot of slots) {
    const track = remote.get(slot).track;
    stage.onRemoteTrack({ endpoint: 'bob', slot, track });
  }
  assert.equal(stage.audios.size, 2);
  assert.equal(stage.volume.entries.size, 2);
  assert.equal(stage.trackListeners.size, 4);
  const previousAudios = [...stage.audios.values()];
  const partial = stateOf(call, 0, [ada]);
  api.call.joinResult = { status: 'joined', state: partial };
  session.hold();
  await session.resume({ call });
  stage.onCallState(partial);
  assert.equal(session.linkCount, 1);
  assert.equal(stage.remote.size, 0);
  assert.equal(stage.audios.size, 0);
  assert.equal(stage.volume.entries.size, 0);
  assert.equal(stage.trackListeners.size, 0);
  assert.equal(stage.levels.levels.has('bob'), false);
  for (const audio of previousAudios) {
    assert.equal(audio.srcObject, null);
    assert.equal(audio.removed, true);
  }
  const restored = stateOf(call, 1, [ada, bob]);
  session.receive('state', restored);
  stage.onCallState(restored);
  assert.equal(links.connections.length, 1);
  assert.equal(stage.videoTrack('bob'), remote.get('camera').track);
  assert.equal(stage.screenTrack('bob'), remote.get('screen').track);
  assert.equal(stage.audios.size, 2);
  assert.equal(stage.volume.entries.size, 2);
  assert.equal(stage.trackListeners.size, 4);
  assert.equal(stage.levels.levels.get('bob'), 0.4);
  for (const audio of stage.audios.values()) assert.equal(audio.volume, 0.5);
  const mutedCamera = { ...bob, camera: false, screen: false };
  const flags = stateOf(call, 2, [ada, mutedCamera]);
  session.receive('state', flags);
  stage.onCallState(flags);
  assert.equal(stage.videoTrack('bob'), null);
  assert.equal(stage.screenTrack('bob'), null);
  assert.equal(stage.audios.size, 1);
  stage.stats.set('bob', {});
  stage.quality.set('bob', {});
  stage.statsShown.add('bob');
  stage.statsHidden.add('bob');
  const departed = stateOf(call, 3, [ada]);
  session.receive('state', departed);
  stage.onCallState(departed);
  assert.equal(session.linkCount, 0);
  assert.equal(stage.remote.size, 0);
  assert.equal(stage.audios.size, 0);
  assert.equal(stage.volume.entries.size, 0);
  assert.equal(stage.trackListeners.size, 0);
  assert.equal(stage.levels.levels.has('bob'), false);
  assert.equal(stage.stats.has('bob'), false);
  assert.equal(stage.quality.has('bob'), false);
  assert.equal(stage.statsShown.has('bob'), false);
  assert.equal(stage.statsHidden.has('bob'), false);
  stage.levels.stop();
  stage.volume.stop();
});

test('forced relay without TURN opens no media link', async (t) => {
  const { CallSession } = await load();
  const links = createConnections([]);
  const call = 'relay';
  const ice = async () => ({
    iceTransportPolicy: 'relay',
    iceServers: [{ urls: 'stun:127.0.0.1' }],
  });
  const session = new CallSession({
    api: createApi(),
    call,
    endpoint: 'ada',
    ice,
    connection: links.connection,
  });
  t.after(() => session.close());
  session.receive(
    'state',
    stateOf(call, 1, [person('ada', 5), person('bob', 1)]),
  );
  await flush();
  assert.equal(links.connections.length, 0);
});

test('local reload keeps guest calls and the smaller id wins', async () => {
  const { LiveCalls } = await import('../application/static/live-calls.js');
  const live = new LiveCalls();
  const chat = `${'a'.repeat(64)}_${'b'.repeat(64)}`;
  const remote = { call: 'Z', chat: `direct:${chat}`, count: 1 };
  live.update({ ...remote, call: 'a' });
  live.update(remote, true);
  assert.equal(live.inChat(chat).call, 'Z');
  assert.deepEqual((await live.reload(async () => [])).gone, ['a']);
  live.end('Z');
  assert.equal(live.inChat(chat).call, 'a');
});
