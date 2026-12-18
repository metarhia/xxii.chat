import { buildDevicesModel, lostText } from './devices-view.js';
import { removeLines, UNLINK_LINES } from './devices-view.js';
import { advance, loadSeen, saveSeen, dismissAll } from './devices-events.js';
import { diffSnapshots } from './devices-events.js';
import { MAX_SIZE } from './account-recovery.js';
import { element } from './view.js';
import { preferencesFor } from './preferences.js';

const POLL_MS = 10000;

const EVENTS = [
  ['identity', 'changed'],
  ['identity', 'state'],
  ['personal', 'state'],
  ['personal', 'changed'],
  ['link', 'state'],
  ['devices', 'changed'],
];

const ERRORS = new Map([
  ['admin/not-admin', 'Only the managing device can do this.'],
  ['account/admin', 'Hand management over before removing this device.'],
  ['account/known-device', 'A removed device can not come back.'],
  ['device/name', 'Use a name of 1 to 32 characters.'],
  ['device/unknown', 'That device was removed already.'],
  ['admin/self', 'This device can not remove itself here.'],
  ['admin/unknown', 'That device is not in this account.'],
  ['account/busy', 'Another change of devices is running. Try again.'],
  ['transfer/head-moved', 'The device list changed. Start again.'],
  ['transfer/kind', 'Only a full device can manage the account.'],
  ['transfer/stale', 'That offer no longer comes from the managing device.'],
  ['package/checksum', 'Check the spelling of the recovery secret.'],
  ['package/length', 'The recovery secret is incomplete.'],
  ['package/label', 'Enter a recovery secret beginning with XXII-RC1.'],
  ['recover/limit', 'Keep at most 31 devices.'],
  ['recover/keep', 'Choose devices from this backup.'],
  ['recover/user', 'Enter the account ID or choose a backup file.'],
  ['account/denied', 'The recovery secret does not fit that account.'],
  ['account/audience', 'The server could not prove its address. Try again.'],
  ['recover/credential', 'The recovery secret does not open this backup.'],
  ['recover/bundle', 'This file is not a backup of an account.'],
  ['recover/already-linked', 'This device already belongs to the account.'],
  ['recover/unavailable', 'Set up recovery before downloading a backup.'],
]);

const removedText = (removed) => {
  if (removed === 0) return 'All devices stay.';
  if (removed === 1) return 'One device loses access.';
  return `${removed} devices lose access.`;
};

const recoveryArgs = async ({ bundle, userId, credential }) => {
  const args = { credential };
  if (bundle) args.bundle = await bundle.text();
  if (userId) args.userId = userId;
  return args;
};

const restoreLines = (kept, removed) => {
  const history =
    kept > 0
      ? 'The earlier encrypted history opens after a device that stays ' +
        'has been online.'
      : 'No device stays, so the earlier encrypted history stays closed.';
  return [
    `This device becomes the manager. ${removedText(removed)}`,
    history,
    'Open chats and messages from contacts stay readable.',
  ];
};

const codeOf = (error) => error?.code ?? error?.message ?? 'error';

const errorText = (error) => {
  const code = codeOf(error);
  return ERRORS.get(code) ?? `Could not do that (${code})`;
};

const createDevicesController = (options) => {
  const { api, identity, copy, notify, ask, openPairing } = options;
  const { resetIdentity, storage } = options;
  const { now = Date.now } = options;
  let page = null;
  let profile = null;
  let model = null;
  let seen = loadSeen(storage);
  let flow = null;
  let labels = {};
  let retry = null;
  let preparingRecovery = false;
  let running = null;
  let again = false;
  let isStarted = false;
  const bound = new WeakSet();
  const storageFor = (userId) => storage ?? preferencesFor(userId);

  const paint = () => {
    if (page === null) return;
    page.update(model, seen.events, flow);
    const own = model?.devices?.find((device) => device.isThis) ?? null;
    profile?.paintDeviceName(own);
  };

  const say = (text, kind = 'info', again = null) => {
    retry = again;
    if (page !== null) page.notice = { text, kind, retry: again !== null };
  };

  const peersOf = async () => {
    try {
      const view = await api.link.state();
      return view.peers.map((peer) => peer.deviceId);
    } catch {
      return [];
    }
  };

  const gather = async () => {
    const found = await identity.identity();
    const membership = await identity.membership();
    const personal = await api.personal.state().catch(() => null);
    const overview = await api.devices.overview().catch(() => ({}));
    const upstream = await api.identity.upstream().catch(() => null);
    const [reachable, files] = await Promise.all([
      peersOf(),
      api.protectedfiles?.state?.().catch(() => null),
    ]);
    return {
      identity: found,
      membership,
      personal,
      overview,
      upstream,
      reachable,
      files,
    };
  };

  const observe = (input) => {
    if (input.membership?.state !== 'ready') return;
    const owner = input.identity?.userId;
    if (owner !== input.membership.userId) return;
    const current = storageFor(owner);
    labels = input.overview.labels ?? {};
    const next = advance(loadSeen(current), input.membership, now(), labels);
    seen = next.seen;
    saveSeen(current, seen);
    for (const event of next.fresh) notify(event.text);
  };

  const settleTransfer = async (input) => {
    const outgoing = input.overview.transfer?.outgoing;
    if (!outgoing || outgoing.phase !== 'proposed') return false;
    const done = await api.devices.transferComplete().catch(() => null);
    return done?.phase === 'settled';
  };

  const run = async () => {
    const input = await gather();
    if (await settleTransfer(input)) return run();
    observe(input);
    const next = buildDevicesModel(input);
    if (model?.userId !== next.userId) flow = null;
    model = next;
    paint();
    options.changed?.(model);
    return model;
  };

  const refresh = () => {
    if (running !== null) {
      again = true;
      return running;
    }
    running = run()
      .catch((error) => say(errorText(error), 'error'))
      .finally(() => {
        running = null;
        if (!again) return;
        again = false;
        refresh();
      });
    return running;
  };

  const lose = (before, again) => {
    const changes = diffSnapshots(before, seen.snapshot, labels);
    const texts = changes.map((change) => change.text);
    say(lostText(texts), 'error', again);
  };

  const act = async (task, done) => {
    const before = seen.snapshot;
    try {
      await task();
      if (done) say(done);
      await refresh();
      return true;
    } catch (error) {
      await refresh();
      const isLost = codeOf(error) === 'entry/prior';
      if (isLost) lose(before, () => act(task, done));
      else say(errorText(error), 'error');
      return false;
    }
  };

  const find = (deviceId) =>
    model?.devices?.find((it) => it.deviceId === deviceId);

  const confirmed = (title, lines, action) => ask({ title, lines, action });

  const handlers = {
    copy: ({ text }) => copy(text, 'Copied'),
    pair: ({ mode }) => openPairing(mode),
    rename: ({ deviceId, name }) =>
      act(() => api.devices.rename({ deviceId, name }), 'Name saved'),
    remove: async ({ device: deviceId }) => {
      const device = find(deviceId);
      const lines = removeLines(device.label);
      const isOk = await confirmed('Remove device?', lines, 'Remove');
      if (!isOk) return;
      await act(() => api.link.revoke({ deviceId }), 'Device removed');
    },
    retry: () => {
      const again = retry;
      say('');
      again?.();
    },
    'leave-dismiss': ({ device: deviceId }) =>
      act(() => api.devices.leaveDismiss({ deviceId })),
    transfer: async ({ device: deviceId }) => {
      const device = find(deviceId);
      const lines = [
        `${device.label} must accept on its own screen first.`,
        'It then manages the account: adding, removing and recovering ' +
          'devices. This device stops managing it.',
      ];
      const isOk = await confirmed('Hand over management?', lines, 'Offer');
      if (!isOk) return;
      const to = deviceId;
      await act(
        () => api.devices.transferPropose({ to }),
        'Waiting for the device to accept',
      );
    },
    'transfer-accept': ({ transfer }) =>
      act(() => api.devices.transferAccept({ transfer }), 'Accepted'),
    'transfer-cancel': () => act(() => api.devices.transferCancel()),
    unlink: async () => {
      const title = 'Unlink this device?';
      const isOk = await confirmed(title, UNLINK_LINES, 'Unlink');
      if (!isOk) return;
      const sent = await api.devices.leave().catch(() => null);
      if (sent === null) say('The leave request could not be sent', 'error');
      await resetIdentity();
      await refresh();
    },
    dismiss: () => {
      seen = dismissAll(seen);
      saveSeen(storageFor(model?.userId), seen);
      paint();
    },
    profile: ({ profile }) => {
      if (!model?.profile?.choices.some((choice) => choice.id === profile)) {
        return;
      }
      act(
        () => api.protectedfiles.configure({ profile, mode: 'on-demand' }),
        'Sync profile saved',
      );
    },
    storage: ({ patch }) =>
      act(
        () => api.protectedfiles.configure(patch),
        'File storage settings saved',
      ),
    'recovery-start': async () => {
      if (preparingRecovery || flow !== null) return;
      preparingRecovery = true;
      const owner = model?.userId;
      try {
        const { package: secret } = await api.devices.recoveryPrepare();
        if (model?.userId !== owner) return;
        flow = { step: 'show', saved: false, package: secret };
        paint();
      } catch (error) {
        say(errorText(error), 'error');
      } finally {
        preparingRecovery = false;
      }
    },
    'recovery-saved': ({ saved: isSaved }) => {
      if (flow === null) return;
      flow = { ...flow, saved: isSaved };
      paint();
    },
    'recovery-copy': () => {
      if (flow?.package) copy(flow.package, 'Recovery secret copied');
    },
    'recovery-cancel': () => {
      flow = null;
      paint();
    },
    'recovery-register': async () => {
      if (flow?.saved !== true || flow.busy) return;
      const { package: text } = flow;
      const task = () => api.devices.recoveryRegister({ package: text });
      const pending = { ...flow, busy: true };
      flow = pending;
      paint();
      const done = 'Recovery enabled. Download your account backup.';
      const isDone = await act(task, done);
      if (flow !== pending) return;
      flow = isDone ? null : { ...pending, busy: false };
      paint();
    },
    'recovery-export': async () => {
      try {
        const text = await api.devices.recoveryExport();
        const file = new Blob([text], { type: 'application/json' });
        const url = URL.createObjectURL(file);
        const link = element('a');
        link.download = 'xxii-account.json';
        link.href = url;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (error) {
        say(errorText(error), 'error');
      }
    },
    'recovery-review': async (request) => {
      if (request.bundle?.size > MAX_SIZE) {
        say('The account backup is too large.', 'error');
        return;
      }
      try {
        const args = await recoveryArgs(request);
        const found = await api.devices.recoveryReview(args);
        if (page !== null) page.backup = { request, ...found };
      } catch (error) {
        say(errorText(error), 'error');
      }
    },
    'recovery-restore': async ({ keep, removed, ...request }) => {
      const own = await identity.identity();
      if (!own) return;
      const lines = restoreLines(keep.length, removed);
      const accepted = await confirmed(
        'Recover this account?',
        lines,
        'Recover',
      );
      if (!accepted) return;
      const restore = async () => {
        const args = await recoveryArgs(request);
        const expected = own.userId;
        return api.devices.recoveryRestore({ ...args, expected, keep });
      };
      await act(restore, 'Account recovered. Set up a new recovery secret.');
    },
    'recovery-verify': async ({ package: text }) => {
      try {
        const found = await api.devices.recoveryVerify({ package: text });
        if (found.isValid) say('The secret matches this account.');
        else say('The secret does not match this account.', 'error');
      } catch (error) {
        say(errorText(error), 'error');
      }
    },
  };

  const bind = (element) => {
    if (bound.has(element)) return;
    bound.add(element);
    for (const name of Object.keys(handlers)) {
      element.addEventListener(`xxii-devices-${name}`, ({ detail }) => {
        handlers[name](detail);
      });
    }
  };

  const start = () => {
    if (isStarted) return;
    isStarted = true;
    for (const [unit, name] of EVENTS) {
      api[unit]?.on?.(name, () => refresh());
    }
    refresh();
    setInterval(() => {
      if (page?.getClientRects().length) refresh();
    }, POLL_MS);
  };

  const renameDevice = async (deviceId, name) => {
    await api.devices.rename({ deviceId, name });
    await refresh();
  };

  const show = (element, settingsProfile) => {
    page = element;
    profile = settingsProfile;
    profile.renameDevice = renameDevice;
    bind(element);
    paint();
    refresh();
  };

  return { start, show, refresh, model: () => model };
};

export { createDevicesController };
