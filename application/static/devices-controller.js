import { buildDevicesModel } from './devices-view.js';
import {
  permissionsImpact,
  revokeLines,
  REVOKE_REASONS,
  UNLINK_LINES,
  heldLines,
  isDestructiveKind,
} from './devices-view.js';
import { advance, loadSeen, saveSeen, dismissAll } from './devices-events.js';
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
  ['admin/blocked', 'The device list has a conflict. Recover first.'],
  ['device/name', 'Use a name of 1 to 32 characters.'],
  ['device/unknown', 'That device is not a member any more.'],
  ['transfer/head-moved', 'The device list changed. Start again.'],
  ['transfer/perms', 'That device cannot manage the account.'],
  ['package/checksum', 'Check the spelling of the recovery secret.'],
  ['package/length', 'The recovery secret is incomplete.'],
  ['package/label', 'Enter a recovery secret beginning with XXII-RC1.'],
  ['store/conflict', 'The device list has a conflict. Recover first.'],
  ['recovery/admin-required', 'Only the managing device can reapply it.'],
  ['recovery/unconfirmed', 'Confirm the reapply first.'],
  ['recovery/device-state', 'Per-device state is never reapplied.'],
  ['recovery/closed', 'That record was already handled.'],
  ['recovery/unsupported', 'That kind of record cannot be reapplied yet.'],
]);

const errorText = (error) => {
  const code = error?.code ?? error?.message ?? 'error';
  return ERRORS.get(code) ?? `Could not do that (${code})`;
};

const createDevicesController = (options) => {
  const { api, identity, copy, notify, ask, openPairing } = options;
  const { resetIdentity, storage } = options;
  const { now = Date.now } = options;
  const drafts = options.drafts ?? { list: () => [], resolve: () => false };
  let page = null;
  let profile = null;
  let model = null;
  let seen = loadSeen(storage);
  let flow = null;
  let preparingRecovery = false;
  let running = null;
  let again = false;
  let isStarted = false;
  const bound = new WeakSet();
  const storageFor = (userId) => storage ?? preferencesFor(userId);

  const paint = () => {
    if (page === null) return;
    page.update(model, seen.events, drafts.list(), flow);
    const own = model?.devices?.find((device) => device.isThis) ?? null;
    profile?.paintDeviceName(own);
  };

  const paintDrafts = () => {
    if (page !== null) page.drafts = drafts.list();
  };

  const conflictOf = (chat) =>
    drafts.list().find((item) => item.chat === chat) ?? null;

  const mergedOf = (versions) => {
    const [first] = versions;
    const text = versions.map((one) => one.text).join('\n\n');
    const mentions = new Map();
    for (const one of versions) {
      for (const [tag, peer] of one.mentions) mentions.set(tag, peer);
    }
    return { ...first, text, mentions: [...mentions] };
  };

  const say = (text, kind = 'info') => {
    if (page !== null) page.notice = { text, kind };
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
    const labels = input.overview.labels ?? {};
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

  const act = async (task, done) => {
    let isDone = true;
    try {
      await task();
      if (done) say(done);
    } catch (error) {
      isDone = false;
      say(errorText(error), 'error');
    }
    await refresh();
    return isDone;
  };

  const find = (deviceId) =>
    model?.devices?.find((it) => it.deviceId === deviceId);

  const confirmed = (title, lines, action) => ask({ title, lines, action });

  const handlers = {
    copy: ({ text }) => copy(text, 'Copied'),
    pair: ({ mode }) => openPairing(mode),
    rename: ({ deviceId, name }) =>
      act(() => api.devices.rename({ deviceId, name }), 'Name saved'),
    permissions: async ({ deviceId, preset }) => {
      const device = find(deviceId);
      const lines = permissionsImpact(device.perms, preset);
      const title = `Change the role of ${device.label}?`;
      const isOk = await confirmed(title, lines, 'Change role');
      if (!isOk) return;
      await act(
        () => api.devices.permissions({ deviceId, preset }),
        'Role changed',
      );
    },
    revoke: async ({ device: deviceId }) => {
      const device = find(deviceId);
      const lines = revokeLines(device.label);
      const value = device.isLeaving ? 'retired' : 'lost';
      const choices = { items: REVOKE_REASONS, value };
      const reason = await ask({
        title: 'Revoke device?',
        lines,
        action: 'Revoke',
        choices,
      });
      if (!reason) return;
      const args = { deviceId, reason };
      await act(() => api.link.revoke(args), 'Device revoked');
    },
    'held-inspect': async ({ id, scope }) => {
      try {
        const found = await api.devices.heldInspect({ id, scope });
        if (found.ok === false) throw Object.assign(new Error(), found);
        if (page) page.heldDetail = { id, lines: heldLines(found) };
      } catch (error) {
        say(errorText(error), 'error');
      }
    },
    'held-discard': async ({ id, scope }) => {
      const lines = ['The record is dropped from this list for good.'];
      const isOk = await confirmed('Discard held record?', lines, 'Discard');
      if (!isOk) return;
      await act(
        () => api.devices.heldDiscard({ id, scope }),
        'Record discarded',
      );
    },
    'held-reapply': async ({ id, scope }) => {
      let found = null;
      try {
        found = await api.devices.heldInspect({ id, scope });
        if (found.ok === false) throw Object.assign(new Error(), found);
      } catch (error) {
        say(errorText(error), 'error');
        return;
      }
      const lines = [
        ...heldLines(found),
        'Reapplying writes a new record from this device. The original ' +
          'stays marked as recovered.',
      ];
      const isOk = await confirmed('Reapply held record?', lines, 'Reapply');
      if (!isOk) return;
      const destructive = isDestructiveKind(found.kind);
      await act(
        () => api.devices.heldReapply({ id, scope, destructive }),
        'Record reapplied',
      );
    },
    'leave-dismiss': ({ device: deviceId }) =>
      act(() => api.devices.leaveDismiss({ deviceId })),
    transfer: async ({ device: deviceId }) => {
      const device = find(deviceId);
      const lines = [
        `${device.label} must accept on its own screen first.`,
        'It then manages the account: adding, revoking and recovering ' +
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
    'draft-use': ({ chat, index }) => {
      const found = conflictOf(chat);
      const version = found?.versions[Number(index)];
      if (version === undefined) return;
      if (!drafts.resolve(chat, version)) {
        say('The draft could not be saved', 'error');
      }
      paint();
    },
    'draft-merge': ({ chat }) => {
      const found = conflictOf(chat);
      if (found === null) return;
      if (!drafts.resolve(chat, mergedOf(found.versions))) {
        say('The draft could not be saved', 'error');
      }
      paint();
    },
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
      const done = 'Recovery enabled. Download your membership backup.';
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
        link.download = 'xxii-membership.json';
        link.href = url;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (error) {
        say(errorText(error), 'error');
      }
    },
    'recovery-restore': async ({ bundle, credential }) => {
      if (bundle.size > MAX_SIZE) {
        say('The membership backup is too large.', 'error');
        return;
      }
      const own = await identity.identity();
      if (!own) return;
      const lines = [
        'This device becomes the manager. Devices in the backup lose access.',
        'Message history requires its encrypted data and keys.',
      ];
      const accepted = await confirmed(
        'Recover this account?',
        lines,
        'Recover',
      );
      if (!accepted) return;
      await act(
        async () =>
          api.devices.recoveryRestore({
            bundle: await bundle.text(),
            credential,
            expected: own.userId,
          }),
        'Account recovered. Set up a new recovery secret.',
      );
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

  return { start, show, refresh, paintDrafts, model: () => model };
};

export { EVENTS, errorText, createDevicesController };
