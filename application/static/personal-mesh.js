const REPORT_MS = 15000;
const LINK_NAMES = ['mesh:', 'failed:', 'connecting:'];

const bindWorker = ({
  mesh,
  link,
  peerchat,
  peerfiles,
  peertransfer,
  direct,
  interval = REPORT_MS,
}) => {
  const report = () => {
    const reachable = mesh.reachable();
    link.peers({ devices: reachable, notes: mesh.notes() }).catch(() => {});
    if (!peerchat) return;
    const devices = reachable.map(({ deviceId, userId }) => ({
      deviceId,
      userId,
    }));
    peerchat.devices({ devices }).catch(() => {});
  };

  let isQueued = false;
  const changed = (name) => {
    const isLink = LINK_NAMES.some((prefix) => name.startsWith(prefix));
    if (!isLink || isQueued) return;
    isQueued = true;
    queueMicrotask(() => {
      isQueued = false;
      report();
    });
  };
  const retry = (message) => {
    const device = message?.device;
    if (typeof device === 'string') mesh.retry(device).catch(() => {});
  };

  const inbound = (message) => link.inbound(message).catch(() => {});
  const outbound = (message) => mesh.pairingOut(message);
  const frame = (message) => peerchat.frame(message).catch(() => {});
  const send = (message) => mesh.syncOut(message);
  const reach = (message) => mesh.reach(message?.scope);
  const file = (frame) =>
    Promise.resolve()
      .then(() => mesh.protectedFile(frame))
      .then((ids) => ids && peerfiles.replyHave({ ...frame, ids }))
      .catch(() => {});
  const transfer = (frame) =>
    Promise.resolve()
      .then(() => mesh.binaryTransfer(frame))
      .catch(() => {});
  const cancel = (frame) => mesh.cancelTransfer(frame);
  const contacts = (view) => {
    const open = (view?.conversations ?? []).filter(
      (entry) => entry.state === 'open' && !entry.blocked,
    );
    mesh.acceptScopes(
      'direct',
      open.map((entry) => entry.chat),
    );
  };

  mesh.on('pairing', inbound);
  link.on('outbound', outbound);
  mesh.on('links', report);
  mesh.board.on('update', changed);
  link.on('retry', retry);
  if (peerchat) {
    mesh.on('sync', frame);
    peerchat.on('outbound', send);
    peerchat.on('reach', reach);
  }
  peerfiles?.on('request', file);
  peertransfer?.on('request', transfer);
  peertransfer?.on('cancel', cancel);
  direct?.on('state', contacts);
  direct?.state?.().then(contacts, () => {});
  const timer = setInterval(report, interval);
  report();

  return () => {
    clearInterval(timer);
    mesh.off('links', report);
    mesh.board.off('update', changed);
    link.off('retry', retry);
    peerfiles?.off('request', file);
    peertransfer?.off('request', transfer);
    peertransfer?.off('cancel', cancel);
    direct?.off('state', contacts);
    mesh.off('pairing', inbound);
    link.off('outbound', outbound);
    if (!peerchat) return;
    mesh.off('sync', frame);
    peerchat.off('outbound', send);
    peerchat.off('reach', reach);
  };
};

export { bindWorker };
