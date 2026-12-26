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

  const listeners = [
    [mesh, 'pairing', inbound],
    [link, 'outbound', outbound],
    [mesh, 'links', report],
    [mesh.board, 'update', changed],
    [link, 'retry', retry],
    [peerchat ? mesh : null, 'sync', frame],
    [peerchat, 'outbound', send],
    [peerchat, 'reach', reach],
    [peerfiles, 'request', file],
    [peertransfer, 'request', transfer],
    [peertransfer, 'cancel', cancel],
    [direct, 'state', contacts],
  ];
  for (const [source, event, listener] of listeners) {
    source?.on(event, listener);
  }
  direct?.state?.().then(contacts, () => {});
  const timer = setInterval(report, interval);
  report();

  return () => {
    clearInterval(timer);
    for (const [source, event, listener] of listeners) {
      source?.off(event, listener);
    }
  };
};

export { bindWorker };
